import argparse
import getpass
import json
import sys
from pathlib import Path

from shapely import force_2d, make_valid
from shapely.geometry import MultiPolygon, mapping, shape
from sqlalchemy import delete, select, update

from app.core.security import hash_password, temporary_password
from app.db.base import utcnow
from app.db.session import SessionLocal
from app.models import AuditLog, AuthSession, MFAChallenge, Organization, Region, RoleAssignment, User, UserProfile
from app.schemas.auth import strong_password, valid_login
from app.seed import seed_catalog, seed_demo


REGION_CODE_KEYS = ("id", "ISO3166-2", "iso_3166_2", "shapeISO")


def import_regions(db, collection: dict, source: str) -> dict:
    """Store the operator's approved region boundaries; real objects are accepted only inside them."""
    if not source.strip() or source.strip() in {"synthetic_demo", "reference_only", "unknown"}:
        raise ValueError("Name the approved source of the boundaries")
    loaded = []
    for feature in collection["features"]:
        properties = {**(feature.get("properties") or {}), "id": feature.get("id") or (feature.get("properties") or {}).get("id")}
        code = next((properties[key] for key in REGION_CODE_KEYS if db.get(Region, str(properties.get(key)))), None)
        if code is None:
            raise ValueError(f"A feature has no known region code (UZ-…): {properties}")
        boundary = make_valid(force_2d(shape(feature["geometry"])))
        if boundary.geom_type == "GeometryCollection":
            # Repairing an outline can leave stray lines and points beside its areas.
            boundary = MultiPolygon([part for item in boundary.geoms if item.geom_type.endswith("Polygon")
                                     for part in getattr(item, "geoms", [item])])
        if boundary.is_empty or not boundary.geom_type.endswith("Polygon"):
            raise ValueError(f"{code}: the boundary is not an area")
        west, south, east, north = boundary.bounds
        if not (55 <= west and east <= 74 and 36.5 <= south and north <= 46):
            raise ValueError(f"{code}: the boundary is outside Uzbekistan; WGS84 longitude/latitude is required")
        region = db.get(Region, code)
        region.geometry = json.loads(json.dumps(mapping(boundary)))
        region.source = source.strip()
        loaded.append(code)
    db.add(AuditLog(action="regions.boundaries_imported", target_type="region", target_id="all"))
    db.commit()
    missing = sorted(set(db.scalars(select(Region.id).where(Region.geometry.is_(None)))) - set(loaded))
    return {"status": "imported", "regions": sorted(loaded), "without_boundary": missing}


def chosen_password() -> str:
    """Asked for at the terminal, or read from standard input, so that it stays out of the command history."""
    value = getpass.getpass("Yangi parol: ") if sys.stdin.isatty() else sys.stdin.readline().rstrip("\r\n")
    if not 6 <= len(value) <= 128:
        raise ValueError("The password must have 6 to 128 characters")
    if len(value) < 8:
        print("Warning: this password is short; change it to a longer one soon", file=sys.stderr)
    return strong_password(value)


def create_administrator(db, login: str, password: str, name: str, synthetic: bool) -> User:
    seed_catalog(db)
    user = User(login=valid_login(login), password_hash=hash_password(password), full_name=name,
                role="super_administrator", employee_status="verified", is_synthetic=synthetic)
    db.add(user)
    db.flush()
    db.add(UserProfile(user_id=user.id))
    db.add(RoleAssignment(user_id=user.id, role_id="super_administrator", max_sensitivity="confidential"))
    db.add(AuditLog(actor_id=user.id, action="admin.bootstrapped", target_type="user", target_id=user.id))
    db.commit()
    return user


def shown_password(args, password: str) -> dict:
    return {} if args.ask_password else {"temporary_password": password}


def main():
    parser = argparse.ArgumentParser(description="FVV GIS operator commands")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("seed-demo", help="Development-only synthetic fixtures")
    sub.add_parser("seed-catalog", help="Administrative regions, categories, initial roles")
    admin = sub.add_parser("create-admin", help="Bootstrap administrator; MFA required at first login")
    admin.add_argument("--login", required=True)
    admin.add_argument("--name", required=True)
    admin.add_argument("--ask-password", action="store_true", help="Choose the password instead of getting a temporary one")
    admin.add_argument("--synthetic", action="store_true")
    reset = sub.add_parser("reset-password", help="A new temporary password, printed once")
    reset.add_argument("--login", required=True)
    reset.add_argument("--ask-password", action="store_true", help="Choose the password instead of getting a temporary one")
    reset.add_argument("--reset-mfa", action="store_true", help="Also forget a lost authenticator app")
    regions = sub.add_parser("import-regions", help="Approved region boundaries as WGS84 GeoJSON with UZ-… codes")
    regions.add_argument("--file", type=Path, required=True, help="- reads standard input")
    regions.add_argument("--source", required=True, help="Who issued or approved the boundaries")
    organization = sub.add_parser("create-organization", help="An organization employees can belong to")
    organization.add_argument("--name", required=True)
    args = parser.parse_args()
    with SessionLocal() as db:
        if args.command == "seed-demo":
            result = seed_demo(db)
        elif args.command == "seed-catalog":
            seed_catalog(db)
            db.commit()
            result = {"status": "catalog_seeded"}
        elif args.command == "import-regions":
            text = sys.stdin.read() if str(args.file) == "-" else args.file.read_text()
            try:
                result = import_regions(db, json.loads(text), args.source)
            except (ValueError, KeyError) as problem:
                parser.error(str(problem))
        elif args.command == "create-organization":
            row = db.scalar(select(Organization).where(Organization.name == args.name))
            status = "exists" if row else "created"
            if row is None:
                row = Organization(name=args.name, is_synthetic=False)
                db.add(row)
                db.flush()
                db.add(AuditLog(action="organization.created", target_type="organization", target_id=row.id))
                db.commit()
            result = {"id": row.id, "status": status}
        elif args.command == "reset-password":
            user = db.scalar(select(User).where(User.login == args.login.strip().lower(), User.deleted_at.is_(None)))
            if user is None:
                parser.error("No account has this login")
            try:
                password = chosen_password() if args.ask_password else temporary_password()
            except ValueError as problem:
                parser.error(str(problem))
            user.password_hash = hash_password(password)
            if args.reset_mfa:
                user.mfa_secret, user.mfa_enabled = None, False
            user.policy_epoch += 1
            db.execute(delete(MFAChallenge).where(MFAChallenge.user_id == user.id))
            db.execute(update(AuthSession).where(AuthSession.user_id == user.id, AuthSession.revoked_at.is_(None))
                       .values(revoked_at=utcnow()))
            db.add(AuditLog(action="operator.password_reset", target_type="user", target_id=user.id,
                            details={"mfa_reset": args.reset_mfa}))
            db.commit()
            result = {"login": user.login, **shown_password(args, password)}
        else:
            try:
                login = valid_login(args.login)
                password = chosen_password() if args.ask_password else temporary_password()
            except ValueError as problem:
                parser.error(str(problem))
            if db.scalar(select(User.id).where(User.login == login)):
                parser.error("Login already exists; use reset-password or the audited administration workflow")
            user = create_administrator(db, login, password, args.name, args.synthetic)
            result = {"id": user.id, "login": login, **shown_password(args, password), "mfa_required": True}
        print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
