"""The API on Vercel, for evaluation with synthetic data only.

The real server is infrastructure/docker: it keeps files, scans them and separates database roles.
Needs a PostgreSQL database with PostGIS (DATABASE_URL). ADMIN_LOGIN and ADMIN_PASSWORD create the
first administrator.
"""
import hashlib
import logging
import os
from pathlib import Path
import sys

SERVICE = Path(__file__).resolve().parents[1] / "services" / "api"
sys.path.insert(0, str(SERVICE))
logger = logging.getLogger("fvv.vercel")


def database_url() -> str:
    # Migrations and advisory locks need a direct connection rather than a transaction pooler.
    for name in ("DATABASE_URL_UNPOOLED", "POSTGRES_URL_NON_POOLING", "DATABASE_URL", "POSTGRES_URL"):
        value = os.environ.get(name, "").strip()
        if value:
            return "postgresql+psycopg://" + value.split("://", 1)[1]
    return ""


def prepare_database() -> None:
    """Creates the tables, the demo data and the administrator; does nothing once they exist."""
    from alembic import command
    from alembic.config import Config
    from alembic.script import ScriptDirectory
    from sqlalchemy import select, text

    from app.cli import create_administrator
    from app.db.session import SessionLocal, engine
    from app.models import User
    from app.seed import seed_demo

    migrations = Config()
    migrations.set_main_option("script_location", str(SERVICE / "alembic"))
    head = ScriptDirectory.from_config(migrations).get_current_head()
    login = os.environ.get("ADMIN_LOGIN", "").strip().lower()
    password = os.environ.get("ADMIN_PASSWORD", "")

    def ready() -> bool:
        with SessionLocal() as db:
            if not db.scalar(text("SELECT to_regclass('alembic_version') IS NOT NULL")):
                return False
            if db.scalar(text("SELECT version_num FROM alembic_version")) != head:
                return False
            if not db.scalar(select(User.id).where(User.login == "administrator")):
                return False
            return not (login and password) or bool(db.scalar(select(User.id).where(User.login == login)))

    if ready():
        return
    with engine.connect() as lock:
        # Several instances can start at once.
        lock.execute(text("SELECT pg_advisory_lock(7203991)"))
        try:
            if ready():
                return
            command.upgrade(migrations, "head")
            with SessionLocal() as db:
                seed_demo(db)
                # Its published password must not open the admin panel of a public site.
                db.scalar(select(User).where(User.login == "administrator")).is_active = False
                db.commit()
                if login and password and not db.scalar(select(User.id).where(User.login == login)):
                    create_administrator(db, login, password, "Bosh administrator", synthetic=True)
        finally:
            lock.execute(text("SELECT pg_advisory_unlock(7203991)"))


def unavailable(message: str):
    from fastapi import FastAPI
    from fastapi.responses import JSONResponse

    application = FastAPI(openapi_url=None)

    @application.api_route("/{path:path}", methods=["GET", "POST", "PATCH", "DELETE"])
    def explain(path: str):
        return JSONResponse({"detail": {"code": "database_not_connected", "message": message}}, status_code=503)

    return application


def create_app():
    url = database_url()
    if not url:
        return unavailable("Ma’lumotlar bazasi hali ulanmagan")
    os.environ["DATABASE_URL"] = url
    os.environ["APP_ENV"] = "development"
    os.environ["LIVE_INTAKE_ENABLED"] = "false"
    os.environ["STORAGE_BACKEND"] = "local"
    os.environ.setdefault("ADMIN_MFA_REQUIRED", "false")
    os.environ["UPLOAD_DIRECTORY"] = "/tmp/uploads"
    # All instances must agree on the key; the database address is already a secret they share.
    os.environ.setdefault("SECRET_KEY", hashlib.sha256(f"fvv-session-key:{url}".encode()).hexdigest())
    os.environ.setdefault("OSRM_URL", "https://routing.openstreetmap.de/routed-car")
    try:
        prepare_database()
        from app.main import app as api
    except Exception as problem:
        # The message can contain the database address.
        logger.error("database_preparation_failed error_type=%s", type(problem).__name__)
        return unavailable("Ma’lumotlar bazasi tayyorlanmadi")
    return api


# Vercel looks for this name at the top level of the file.
app = create_app()
