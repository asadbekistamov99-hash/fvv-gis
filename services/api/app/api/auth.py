from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
import jwt
import pyotp
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.policy import ADMIN_ROLES, effective_roles
from app.core.security import decode_token, decrypt_secret, encode_token, encrypt_secret, hash_password, hash_secret, random_token, token_hash, verify_password
from app.db.base import new_id, utcnow
from app.db.session import get_db
from app.models import AuditLog, AuthSession, DeviceRegistration, District, EmployeeVerification, MFAChallenge, Notification, Organization, RefreshToken, Region, RolePermission, User, UserProfile
from app.schemas.auth import EmployeeApplicationRequest, GoogleLoginRequest, MFAEnrollRequest, MFAVerifyRequest, PasswordChangeRequest, PasswordLoginRequest, ProfileUpdate, RefreshRequest

router = APIRouter(tags=["Authentication"])
MFA_MAX_ATTEMPTS = 5
MAX_FAILURES = 10
FAILURE_WINDOW = timedelta(minutes=15)
bearer = HTTPBearer(auto_error=False)


def error(status: int, code: str, message: str):
    return HTTPException(status, detail={"code": code, "message": message})


def audit(db, action, user_id=None, target_id=None, outcome="success", details=None):
    db.add(AuditLog(actor_id=user_id, action=action, target_type="authentication", target_id=target_id,
                    outcome=outcome, details=details or {}))


def serialize_user(db: Session, user: User) -> dict:
    profile = db.get(UserProfile, user.id)
    roles = effective_roles(db, user)
    permissions = sorted(set(db.scalars(select(RolePermission.permission_id).where(RolePermission.role_id.in_(roles)))))
    return {"id": user.id, "login": user.login, "email": user.email, "phone": user.phone,
            "has_password": user.password_hash is not None, "full_name": user.full_name, "role": user.role,
            "roles": sorted(roles), "permissions": permissions, "employee_status": user.employee_status,
            "organization_id": user.organization_id, "region_id": user.region_id, "district_id": user.district_id,
            "is_active": user.is_active, "is_synthetic": user.is_synthetic, "policy_epoch": user.policy_epoch,
            "mfa_enabled": user.mfa_enabled, "language": profile.language if profile else "uz",
            "notification_preferences": profile.notification_preferences if profile else {},
            "created_at": user.created_at.isoformat()}


def intake_allowed(is_synthetic: bool):
    if is_synthetic:
        if settings.is_development and settings.allow_synthetic_registration:
            return
        # Test accounts have published passwords.
        raise error(403, "synthetic_account", "Sinov hisoblari bu serverda ishlamaydi")
    if not (settings.live_intake_enabled and settings.live_policy_ready):
        raise error(503, "live_intake_disabled", "Haqiqiy ma’lumot qabul qilish operator siyosati tasdiqlanguncha yopiq")


def live_intake_open() -> bool:
    return settings.live_intake_enabled and settings.live_policy_ready


@router.post("/auth/google")
def login_with_google(payload: GoogleLoginRequest, db: Session = Depends(get_db)):
    """Citizens sign in with Google; the account is created the first time."""
    from app.integrations import GoogleUnavailable, verify_google_credential

    if not settings.google_client_id:
        raise error(503, "google_not_configured", "Google orqali kirish sozlanmagan")
    try:
        claims = verify_google_credential(payload.credential)
    except GoogleUnavailable:
        raise error(503, "google_unavailable", "Google xizmati javob bermadi. Keyinroq qayta urinib ko‘ring") from None
    except ValueError:
        raise error(401, "invalid_google_credential", "Google orqali kirish tasdiqlanmadi. Qayta urinib ko‘ring") from None
    email = claims.get("email")
    if not email or not claims.get("email_verified"):
        raise error(403, "google_email_unverified", "Google hisobingizdagi email tasdiqlanmagan")
    user = db.scalar(select(User).where(User.google_sub == claims["sub"]))
    if user is None:
        # Before live intake opens, only a development server accepts anyone, and as test data.
        synthetic = settings.is_development and not live_intake_open()
        intake_allowed(synthetic)
        name = (claims.get("name") or "").strip()
        user = User(google_sub=claims["sub"], email=email, full_name=(name if len(name) >= 2 else email)[:200],
                    role="citizen", employee_status="none", is_synthetic=synthetic)
        db.add(user)
        db.flush()
        db.add(UserProfile(user_id=user.id))
        audit(db, "auth.citizen_registered", user.id)
    else:
        if not user.is_active or user.deleted_at:
            raise error(401, "invalid_account", "Hisob mavjud emas yoki kirish to‘xtatilgan")
        intake_allowed(user.is_synthetic)
        user.email = email
    if user.role != "citizen" or user.mfa_enabled:
        raise error(403, "password_required", "Bu hisobga login va parol bilan kiriladi")
    result = issue_session(db, user, payload.device_id)
    audit(db, "auth.login_google", user.id)
    db.commit()
    return result


@router.post("/auth/register", status_code=201)
def apply_as_employee(payload: EmployeeApplicationRequest, db: Session = Depends(get_db)):
    """An employee chooses a login and password; internal data opens only after an administrator approves."""
    intake_allowed(payload.is_synthetic)
    if not db.get(Region, payload.region_id) or not payload.department.strip():
        raise error(422, "employee_details_required", "Hudud va bo‘limni to‘ldiring")
    if not payload.organization_id and not payload.organization_name.strip():
        raise error(422, "organization_required", "Tashkilotni kiriting")
    if payload.organization_id and not db.get(Organization, payload.organization_id):
        raise error(422, "invalid_organization", "Tashkilot topilmadi")
    if payload.district_id:
        district = db.get(District, payload.district_id)
        if not district or district.region_id != payload.region_id:
            raise error(422, "invalid_district", "Tuman hududga mos emas")
    if db.scalar(select(User.id).where(User.login == payload.login)):
        raise error(409, "login_taken", "Bu login band. Boshqasini tanlang")
    user = User(login=payload.login, password_hash=hash_password(payload.password), full_name=payload.full_name,
                phone=payload.phone, role="pending_employee", employee_status="pending_verification",
                organization_id=payload.organization_id, region_id=payload.region_id,
                district_id=payload.district_id, is_synthetic=payload.is_synthetic)
    db.add(user)
    db.flush()
    db.add(UserProfile(user_id=user.id, department=payload.department))
    db.add(EmployeeVerification(user_id=user.id, full_name=payload.full_name, organization_id=payload.organization_id,
                                organization_name=payload.organization_name, department=payload.department,
                                region_id=payload.region_id, district_id=payload.district_id,
                                verification_reference=payload.verification_reference,
                                requested_role=payload.requested_role))
    result = issue_session(db, user, payload.device_id)
    audit(db, "auth.employee_registered", user.id)
    db.commit()
    return result


def refuse_guessing(db: Session, action: str, condition):
    failures = db.scalar(select(func.count()).select_from(AuditLog).where(
        AuditLog.action == action, condition, AuditLog.created_at > utcnow() - FAILURE_WINDOW))
    if failures >= MAX_FAILURES:
        raise error(429, "too_many_attempts", "Juda ko‘p noto‘g‘ri urinish. 15 daqiqadan keyin qayta urinib ko‘ring")


def refuse_password_guessing(db: Session, login: str) -> str:
    """Counts wrong passwords per login, known or not, so that the answer does not reveal which exist."""
    key = hash_secret(f"login:{login}")
    refuse_guessing(db, "auth.password_failed", AuditLog.target_id == key)
    return key


@router.post("/auth/login")
def login(payload: PasswordLoginRequest, db: Session = Depends(get_db)):
    key = refuse_password_guessing(db, payload.login)
    user = db.scalar(select(User).where(User.login == payload.login))
    password_ok = verify_password(payload.password, user.password_hash if user else None)
    if not user or not password_ok or not user.is_active or user.deleted_at:
        audit(db, "auth.password_failed", user.id if user else None, key, outcome="denied")
        db.commit()
        raise error(401, "invalid_credentials", "Login yoki parol noto‘g‘ri")
    intake_allowed(user.is_synthetic)
    if payload.audience == "employee" and user.role in ADMIN_ROLES:
        raise error(403, "ADMIN_USE_DEDICATED_LOGIN", "Administrator “Admin panel” tugmasi orqali kiradi")
    if payload.audience == "admin" and user.role not in ADMIN_ROLES:
        raise error(403, "ADMIN_ROLE_REQUIRED", "Bu oyna faqat administratorlar uchun")
    if user.role in ADMIN_ROLES or user.mfa_enabled:
        return start_mfa(db, user)
    result = issue_session(db, user, payload.device_id)
    audit(db, "auth.login_password", user.id)
    db.commit()
    return result


def start_mfa(db: Session, user: User) -> dict:
    challenge = MFAChallenge(user_id=user.id, expires_at=utcnow() + timedelta(minutes=5))
    db.add(challenge)
    db.flush()
    token = encode_token({"sub": user.id, "challenge": challenge.id}, purpose="mfa", minutes=5)
    audit(db, "auth.mfa_requested", user.id)
    db.commit()
    return {"mfa_required": True, "mfa_setup_required": not user.mfa_enabled, "mfa_challenge_token": token}


def issue_session(db: Session, user: User, device_id="unknown", mfa_verified=False, session=None):
    if session is None:
        session = AuthSession(user_id=user.id, device_id=device_id, mfa_verified=mfa_verified,
                              expires_at=utcnow() + timedelta(days=settings.refresh_token_days))
        db.add(session)
        db.flush()
    raw_refresh = random_token()
    db.add(RefreshToken(session_id=session.id, token_hash=token_hash(raw_refresh), expires_at=session.expires_at))
    access = encode_token({"sub": user.id, "sid": session.id, "epoch": user.policy_epoch},
                          minutes=settings.access_token_minutes)
    return {"access_token": access, "refresh_token": raw_refresh, "token_type": "bearer",
            "expires_in": settings.access_token_minutes * 60, "user": serialize_user(db, user)}


def mfa_user(db, token):
    try:
        claims = decode_token(token, purpose="mfa")
    except jwt.InvalidTokenError:
        raise error(401, "invalid_mfa_challenge", "Tasdiqlash muddati tugagan") from None
    user = db.get(User, claims["sub"])
    if not user or not user.is_active or user.deleted_at:
        raise error(401, "invalid_mfa_challenge", "Hisobga kirish yopilgan")
    challenge = db.scalar(select(MFAChallenge).where(MFAChallenge.id == claims.get("challenge")).with_for_update())
    if not challenge or challenge.user_id != user.id or challenge.expires_at <= utcnow() or challenge.attempts >= MFA_MAX_ATTEMPTS:
        raise error(401, "invalid_mfa_challenge", "Tasdiqlash muddati tugagan")
    return user, challenge


@router.post("/auth/mfa/enroll")
def mfa_enroll(payload: MFAEnrollRequest, db: Session = Depends(get_db)):
    user, challenge = mfa_user(db, payload.challenge_token)
    if user.mfa_enabled:
        raise error(409, "mfa_already_enabled", "Ikki bosqichli himoya yoqilgan")
    if not user.mfa_secret:
        user.mfa_secret = encrypt_secret(pyotp.random_base32())
    secret = decrypt_secret(user.mfa_secret)
    audit(db, "auth.mfa_enrollment_started", user.id)
    db.commit()
    return {"secret": secret, "provisioning_uri": pyotp.TOTP(secret).provisioning_uri(user.login or user.email or user.id, issuer_name="FVV GIS Independent")}


@router.post("/auth/mfa/verify")
def mfa_verify(payload: MFAVerifyRequest, db: Session = Depends(get_db)):
    user, challenge = mfa_user(db, payload.challenge_token)
    refuse_guessing(db, "auth.mfa_failed", AuditLog.actor_id == user.id)
    challenge.attempts += 1
    if not user.mfa_secret or not pyotp.TOTP(decrypt_secret(user.mfa_secret)).verify(payload.code, valid_window=1):
        audit(db, "auth.mfa_failed", user.id, outcome="denied")
        db.commit()
        raise error(400, "invalid_mfa", "Tasdiqlash kodi noto‘g‘ri")
    user.mfa_enabled = True
    result = issue_session(db, user, payload.device_id, mfa_verified=True)
    db.delete(challenge)
    audit(db, "auth.mfa_login", user.id)
    db.commit()
    return result


def optional_user(credentials: HTTPAuthorizationCredentials | None = Depends(bearer), db: Session = Depends(get_db)):
    if credentials is None:
        return None
    try:
        claims = decode_token(credentials.credentials)
    except jwt.InvalidTokenError:
        raise error(401, "invalid_token", "Qayta tizimga kiring") from None
    user = db.get(User, claims["sub"])
    session = db.get(AuthSession, claims.get("sid"))
    if not user or not session or session.user_id != user.id or not user.is_active or user.deleted_at or session.revoked_at or session.expires_at <= utcnow():
        raise error(401, "session_revoked", "Sessiya bekor qilingan")
    if claims.get("epoch") != user.policy_epoch:
        raise error(401, "policy_changed", "Ruxsatlar o‘zgardi; sessiyani yangilang")
    if (user.role in ADMIN_ROLES or user.mfa_enabled) and not session.mfa_verified:
        raise error(403, "mfa_required", "Ikki bosqichli tasdiqlash kerak")
    return user


def get_current_user(user: User | None = Depends(optional_user)) -> User:
    if not user:
        raise error(401, "authentication_required", "Tizimga kiring")
    return user


@router.post("/auth/refresh")
def refresh(payload: RefreshRequest, db: Session = Depends(get_db)):
    old = db.scalar(select(RefreshToken).where(RefreshToken.token_hash == token_hash(payload.refresh_token)).with_for_update())
    if not old:
        raise error(401, "invalid_refresh", "Qayta tizimga kiring")
    session = db.get(AuthSession, old.session_id)
    user = db.get(User, session.user_id) if session else None
    if old.used_at:
        if session:
            session.revoked_at = utcnow()
            audit(db, "auth.refresh_reuse", session.user_id, session.id, outcome="denied")
        db.commit()
        raise error(401, "refresh_reuse", "Sessiya xavfsizlik sababli bekor qilindi")
    if not session or session.revoked_at or old.expires_at <= utcnow() or not user or not user.is_active or user.deleted_at:
        raise error(401, "session_revoked", "Sessiya bekor qilingan")
    if (user.role in ADMIN_ROLES or user.mfa_enabled) and not session.mfa_verified:
        session.revoked_at = utcnow()
        db.commit()
        raise error(401, "mfa_required", "Ikki bosqichli tasdiqlash bilan qayta kiring")
    old.used_at = utcnow()
    result = issue_session(db, user, session=session)
    db.commit()
    return result


@router.post("/auth/logout")
def logout(request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    claims = decode_token(request.headers["authorization"].split(" ", 1)[1])
    session = db.get(AuthSession, claims["sid"])
    session.revoked_at = utcnow()
    for device in db.scalars(select(DeviceRegistration).where(DeviceRegistration.user_id == user.id,
                                                               DeviceRegistration.device_id == session.device_id)).all():
        device.revoked_at = utcnow()
    audit(db, "auth.logout", user.id, session.id)
    db.commit()
    return {"status": "logged_out"}


@router.get("/users/me", tags=["Profile"])
def me(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return serialize_user(db, user)


@router.patch("/users/me", tags=["Profile"])
def update_me(payload: ProfileUpdate, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    profile = db.get(UserProfile, user.id)
    if not profile:
        profile = UserProfile(user_id=user.id)
        db.add(profile)
    if payload.full_name is not None:
        user.full_name = payload.full_name
    if payload.language is not None:
        profile.language = payload.language
    if payload.notification_preferences is not None:
        profile.notification_preferences = payload.notification_preferences
    audit(db, "profile.updated", user.id, user.id)
    db.commit()
    return serialize_user(db, user)


@router.post("/users/me/password", tags=["Profile"])
def change_password(payload: PasswordChangeRequest, request: Request, user: User = Depends(get_current_user),
                    db: Session = Depends(get_db)):
    if not user.login or not user.password_hash:
        raise error(409, "no_password", "Bu hisobga Google orqali kiriladi, uning paroli yo‘q")
    key = refuse_password_guessing(db, user.login)
    if not verify_password(payload.current_password, user.password_hash):
        audit(db, "auth.password_failed", user.id, key, outcome="denied")
        db.commit()
        raise error(400, "invalid_password", "Joriy parol noto‘g‘ri")
    user.password_hash = hash_password(payload.new_password)
    # Whoever knew the old password is signed out everywhere else.
    current = decode_token(request.headers["authorization"].split(" ", 1)[1])["sid"]
    for session in db.scalars(select(AuthSession).where(AuthSession.user_id == user.id, AuthSession.id != current,
                                                        AuthSession.revoked_at.is_(None))).all():
        session.revoked_at = utcnow()
    db.execute(delete(MFAChallenge).where(MFAChallenge.user_id == user.id))
    audit(db, "auth.password_changed", user.id, user.id)
    db.commit()
    return {"status": "changed"}


@router.delete("/users/me", tags=["Profile"])
def delete_me(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    db.execute(delete(MFAChallenge).where(MFAChallenge.user_id == user.id))
    user.is_active = False
    user.deleted_at = utcnow()
    user.login = user.google_sub = user.email = user.phone = user.password_hash = None
    user.full_name = "O‘chirilgan hisob"
    user.mfa_secret = None
    user.policy_epoch += 1
    for session in db.scalars(select(AuthSession).where(AuthSession.user_id == user.id)).all():
        session.revoked_at = utcnow()
    for device in db.scalars(select(DeviceRegistration).where(DeviceRegistration.user_id == user.id)).all():
        device.revoked_at = utcnow()
        device.push_token = "revoked"
    profile = db.get(UserProfile, user.id)
    if profile:
        db.delete(profile)
    audit(db, "account.deleted", user.id, user.id, details={"retention_policy": settings.retention_policy_reference or "synthetic_development"})
    db.commit()
    return {"status": "deleted", "retention_policy": settings.retention_policy_reference or "synthetic_development"}


@router.get("/auth/sessions")
def list_sessions(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = db.scalars(select(AuthSession).where(AuthSession.user_id == user.id, AuthSession.revoked_at.is_(None))).all()
    return {"items": [{"id": s.id, "device_id": s.device_id, "created_at": s.created_at.isoformat(),
                        "expires_at": s.expires_at.isoformat()} for s in rows], "total": len(rows)}


@router.delete("/auth/sessions/{session_id}")
def revoke_session(session_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    session = db.get(AuthSession, session_id)
    if not session or session.user_id != user.id:
        raise error(404, "not_found", "Sessiya topilmadi")
    session.revoked_at = utcnow()
    audit(db, "auth.session_revoked", user.id, session.id)
    db.commit()
    return {"status": "revoked"}


@router.post("/auth/mfa/setup")
def start_optional_mfa(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if user.mfa_enabled:
        raise error(409, "mfa_already_enabled", "Ikki bosqichli himoya yoqilgan")
    return start_mfa(db, user)
