"""Real database/API authentication checks; Google's keys are replaced by a key made here."""
from datetime import datetime, timedelta, timezone
import json
import time
from types import SimpleNamespace
from uuid import uuid4

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID
import jwt
import pyotp
import pytest
from sqlalchemy import select

from app.core.config import settings
from app.core.security import hash_password
from app.db.base import utcnow
from app.models import EmployeeVerification, MFAChallenge, Organization, RoleAssignment, User, UserProfile

CLIENT_ID = "synthetic-test.apps.googleusercontent.com"
PASSWORD = "Parol2026x"
KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)


def new_login():
    return f"qa-{uuid4().hex[:12]}"


def bearer(tokens):
    return {"Authorization": f"Bearer {tokens['access_token']}"}


def apply(client, **fields):
    payload = {"login": new_login(), "password": PASSWORD, "full_name": "SINTETIK TEST", "organization_name": "SINTETIK",
               "department": "Sinov bo‘limi", "region_id": "UZ-TK", "is_synthetic": True, **fields}
    return payload, client.post("/api/v1/auth/register", json=payload)


def sign_in(client, login, password=PASSWORD):
    return client.post("/api/v1/auth/login", json={"login": login, "password": password})


def staff(db, role="verified_employee", **fields):
    user = User(login=new_login(), full_name="SINTETIK QA", role=role, employee_status="verified", is_synthetic=True,
                password_hash=hash_password(PASSWORD), **fields)
    db.add(user)
    db.flush()
    db.add(UserProfile(user_id=user.id))
    db.add(RoleAssignment(user_id=user.id, role_id=role, max_sensitivity="confidential"))
    db.commit()
    return user


@pytest.fixture
def google(monkeypatch):
    """Signs ID tokens the way Google does; only the download of its public keys is intercepted."""
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "synthetic")])
    now = datetime.now(timezone.utc)
    certificate = (x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(KEY.public_key())
                   .serial_number(1).not_valid_before(now - timedelta(days=1)).not_valid_after(now + timedelta(days=1))
                   .sign(KEY, hashes.SHA256()))
    certificates = {"key-1": certificate.public_bytes(serialization.Encoding.PEM).decode()}
    monkeypatch.setattr("google.auth.transport.requests.Request.__call__",
                        lambda *args, **kwargs: SimpleNamespace(status=200, data=json.dumps(certificates).encode()))
    monkeypatch.setattr(settings, "google_client_id", CLIENT_ID)

    def credential(key=KEY, **claims):
        issued = int(time.time())
        return jwt.encode({"iss": "https://accounts.google.com", "aud": CLIENT_ID, "sub": uuid4().hex,
                           "email": "citizen@example.test", "email_verified": True, "name": "Sinov Fuqaro",
                           "iat": issued, "exp": issued + 3600, **claims}, key, algorithm="RS256", headers={"kid": "key-1"})
    return credential


def google_sign_in(client, credential):
    return client.post("/api/v1/auth/google", json={"credential": credential, "device_id": "qa"})


def test_citizen_signs_in_with_google_and_returns_to_the_same_account(client, google):
    first = google_sign_in(client, google(sub="g-1"))
    assert first.status_code == 200, first.text
    user = first.json()["user"]
    assert (user["role"], user["email"], user["full_name"]) == ("citizen", "citizen@example.test", "Sinov Fuqaro")
    assert not user["has_password"] and user["login"] is None
    # The email may change at Google; the account follows Google's own identifier.
    again = google_sign_in(client, google(sub="g-1", email="new@example.test")).json()["user"]
    assert (again["id"], again["email"]) == (user["id"], "new@example.test")
    assert google_sign_in(client, google(sub="g-2")).json()["user"]["id"] != user["id"]


@pytest.mark.parametrize("claims, status", [
    ({"aud": "another-app.apps.googleusercontent.com"}, 401),
    ({"iss": "https://attacker.example"}, 401),
    ({"iat": int(time.time()) - 7200, "exp": int(time.time()) - 3600}, 401),
    ({"email_verified": False}, 403),
])
def test_unsuitable_google_tokens_are_refused(client, google, claims, status):
    assert google_sign_in(client, google(**claims)).status_code == status


def test_forged_google_token_is_refused(client, google):
    forged = google(key=rsa.generate_private_key(public_exponent=65537, key_size=2048))
    response = google_sign_in(client, forged)
    assert response.status_code == 401 and response.json()["detail"]["code"] == "invalid_google_credential"
    assert google_sign_in(client, "x" * 40).status_code == 401


def test_google_outage_and_missing_configuration_are_reported(client, google, monkeypatch):
    from google.auth.exceptions import TransportError

    def unreachable(*args, **kwargs):
        raise TransportError("offline")

    monkeypatch.setattr("google.auth.transport.requests.Request.__call__", unreachable)
    assert google_sign_in(client, google()).json()["detail"]["code"] == "google_unavailable"
    monkeypatch.setattr(settings, "google_client_id", "")
    assert google_sign_in(client, google()).json()["detail"]["code"] == "google_not_configured"
    assert client.get("/api/v1/public/config").json()["google_client_id"] is None


def test_google_never_opens_an_employee_account(client, db, google):
    employee = staff(db, email="citizen@example.test")
    assert google_sign_in(client, google()).json()["user"]["id"] != employee.id
    employee.google_sub = "g-staff"
    db.commit()
    assert google_sign_in(client, google(sub="g-staff")).status_code == 403


def test_suspended_citizen_cannot_return_through_google(client, db, google):
    user_id = google_sign_in(client, google(sub="g-3")).json()["user"]["id"]
    db.get(User, user_id).is_active = False
    db.commit()
    assert google_sign_in(client, google(sub="g-3")).status_code == 401


def test_deleted_account_keeps_no_identity(client, db, google):
    tokens = google_sign_in(client, google(sub="g-4")).json()
    assert client.delete("/api/v1/users/me", headers=bearer(tokens)).status_code == 200
    user = db.get(User, tokens["user"]["id"])
    assert (user.google_sub, user.email, user.login, user.phone, user.password_hash) == (None,) * 5
    assert google_sign_in(client, google(sub="g-4")).json()["user"]["id"] != user.id


def test_refresh_rotation_ends_a_reused_session(client):
    tokens = apply(client)[1].json()
    rotated = client.post("/api/v1/auth/refresh", json={"refresh_token": tokens["refresh_token"]})
    assert rotated.status_code == 200, rotated.text
    assert rotated.json()["refresh_token"] != tokens["refresh_token"]
    assert client.post("/api/v1/auth/refresh", json={"refresh_token": tokens["refresh_token"]}).status_code == 401
    assert client.get("/api/v1/users/me", headers=bearer(rotated.json())).status_code == 401


def test_employee_signs_in_with_login_and_password(client, db):
    payload, created = apply(client, phone="90 123 45 67")
    assert created.status_code == 201, created.text
    stored = db.scalar(select(User).where(User.login == payload["login"]))
    assert stored.phone == "+998901234567" and PASSWORD not in stored.password_hash
    ok = sign_in(client, f" {payload['login'].upper()} ")
    assert ok.status_code == 200 and ok.json()["user"]["login"] == payload["login"]
    wrong, unknown = sign_in(client, payload["login"], "Notogri999"), sign_in(client, new_login())
    assert wrong.status_code == unknown.status_code == 401
    assert wrong.json()["detail"] == unknown.json()["detail"]


@pytest.mark.parametrize("fields, status", [
    ({"password": "onlyletters"}, 422), ({"password": "a1"}, 422), ({"login": "Ўзбек"}, 422), ({"login": "ab"}, 422),
    ({"role": "super_administrator"}, 422), ({"region_id": "UZ-XX"}, 422), ({"department": " "}, 422),
    ({"organization_name": ""}, 422), ({"phone": "123"}, 422), ({"is_synthetic": False}, 503),
])
def test_unsuitable_applications_are_refused(client, fields, status):
    assert apply(client, **fields)[1].status_code == status


def test_login_can_be_taken_once(client):
    payload, _ = apply(client)
    response = apply(client, login=payload["login"].upper())[1]
    assert response.status_code == 409 and response.json()["detail"]["code"] == "login_taken"


def test_password_guessing_is_stopped_for_known_and_unknown_logins(client, db):
    for login in (staff(db).login, new_login()):
        for _ in range(10):
            assert sign_in(client, login, "Notogri999").status_code == 401
        assert sign_in(client, login).status_code == 429


def test_test_accounts_do_not_work_on_a_real_server(client, db, monkeypatch):
    employee = staff(db)
    monkeypatch.setattr(settings, "app_env", "production")
    monkeypatch.setattr("app.main.rate_limited", _never_limited)
    assert sign_in(client, employee.login).status_code == 403


async def _never_limited(request):
    return False


def test_employee_application_requires_independent_approval(client, db):
    org = Organization(name="SINTETIK QA tashkilot", is_synthetic=True)
    db.add(org)
    db.flush()
    pending = apply(client, organization_id=org.id, requested_role="super_administrator")[1].json()
    assert pending["user"]["role"] == "pending_employee"
    assert pending["user"]["employee_status"] == "pending_verification"
    assert client.get("/api/v1/infrastructure", headers=bearer(pending)).status_code == 403
    from app.api.auth import issue_session
    admin = bearer(issue_session(db, staff(db, "super_administrator"), mfa_verified=True))
    db.commit()
    listed = client.get("/api/v1/admin/employee-verifications", headers=admin).json()["items"]
    assert pending["user"]["login"] in [item["login"] for item in listed]
    verification = db.scalar(select(EmployeeVerification).where(EmployeeVerification.user_id == pending["user"]["id"]))
    decision = client.post(f"/api/v1/admin/employee-verifications/{verification.id}/approve", headers=admin,
                           json={"role": "verified_employee", "region_id": "UZ-TK", "organization_id": org.id, "reference": "SYNTHETIC-APPROVED"})
    assert decision.status_code == 200, decision.text
    assert client.get("/api/v1/users/me", headers=bearer(pending)).status_code == 401
    assert sign_in(client, pending["user"]["login"]).json()["user"]["role"] == "verified_employee"


def test_administrator_must_enroll_mfa_and_cannot_reuse_challenge(client, db):
    admin = staff(db, "system_administrator")
    limited = sign_in(client, admin.login).json()
    assert limited["mfa_required"] and limited["mfa_setup_required"] and "access_token" not in limited
    token = {"challenge_token": limited["mfa_challenge_token"]}
    secret = client.post("/api/v1/auth/mfa/enroll", json=token).json()["secret"]
    payload = {**token, "code": pyotp.TOTP(secret).now()}
    verified = client.post("/api/v1/auth/mfa/verify", json=payload)
    assert verified.status_code == 200, verified.text
    assert verified.json()["user"]["mfa_enabled"]
    assert client.post("/api/v1/auth/mfa/verify", json=payload).status_code == 401
    assert not sign_in(client, admin.login).json()["mfa_setup_required"]


def test_authenticator_codes_cannot_be_guessed(client, db):
    admin = staff(db, "system_administrator", mfa_enabled=True)
    from app.core.security import encrypt_secret
    secret = pyotp.random_base32()
    admin.mfa_secret = encrypt_secret(secret)
    db.commit()
    good = pyotp.TOTP(secret).now()
    bad = f"{(int(good) + 1) % 1_000_000:06d}"

    def attempt(code, token):
        return client.post("/api/v1/auth/mfa/verify", json={"challenge_token": token, "code": code}).status_code

    for _ in range(2):
        token = sign_in(client, admin.login).json()["mfa_challenge_token"]
        assert [attempt(bad, token) for _ in range(5)] == [400] * 5
        assert attempt(good, token) == 401
    # Starting again does not give more guesses.
    assert attempt(good, sign_in(client, admin.login).json()["mfa_challenge_token"]) == 429


def test_changing_the_password_ends_other_sessions(client, db):
    login = staff(db).login
    here, elsewhere = sign_in(client, login).json(), sign_in(client, login).json()

    def change(current, new):
        return client.post("/api/v1/users/me/password", headers=bearer(here), json={"current_password": current, "new_password": new})

    assert change("Notogri999", "Yangi2026x").status_code == 400
    assert change(PASSWORD, "qisqa").status_code == 422
    assert change(PASSWORD, "Yangi2026x").status_code == 200
    assert client.get("/api/v1/users/me", headers=bearer(here)).status_code == 200
    assert client.get("/api/v1/users/me", headers=bearer(elsewhere)).status_code == 401
    assert sign_in(client, login).status_code == 401
    assert sign_in(client, login, "Yangi2026x").status_code == 200


def test_administrator_resets_a_forgotten_password(client, db, google):
    from app.api.auth import issue_session
    employee, boss = staff(db), staff(db, "super_administrator")
    admin = staff(db, "system_administrator")
    tokens = sign_in(client, employee.login).json()
    headers = bearer(issue_session(db, admin, mfa_verified=True))
    db.commit()

    def reset(user_id, by=headers):
        return client.post(f"/api/v1/admin/users/{user_id}/password", headers=by)

    result = reset(employee.id)
    assert result.status_code == 200, result.text
    assert client.get("/api/v1/users/me", headers=bearer(tokens)).status_code == 401
    assert sign_in(client, employee.login).status_code == 401
    assert sign_in(client, employee.login, result.json()["temporary_password"]).status_code == 200
    assert reset(boss.id).status_code == 403 and reset(admin.id).status_code == 403
    assert reset(google_sign_in(client, google()).json()["user"]["id"]).status_code == 404
    colleague = sign_in(client, staff(db).login).json()
    assert reset(employee.id, bearer(colleague)).status_code == 403


def test_administrator_creates_employee_with_login_and_password(client, db):
    from app.api.auth import issue_session
    admin = staff(db, "system_administrator")
    headers = bearer(issue_session(db, admin, mfa_verified=True))
    employee = staff(db)
    employee_headers = bearer(sign_in(client, employee.login).json())
    db.commit()

    def create(payload, by=headers):
        return client.post("/api/v1/admin/users", headers=by, json=payload)

    auto = create({"login": "yangi.xodim", "full_name": "Yangi Xodim", "role": "verified_employee", "region_id": "UZ-TK"})
    assert auto.status_code == 201, auto.text
    auto_body = auto.json()
    assert auto_body["temporary_password"]
    assert sign_in(client, "yangi.xodim", auto_body["temporary_password"]).status_code == 200

    custom = create({
        "login": "tayinlangan",
        "password": "Assigned2026",
        "email": "xodim@example.test",
        "full_name": "Tayinlangan Xodim",
        "role": "infrastructure_inspector",
        "region_id": "UZ-NW",
    })
    assert custom.status_code == 201, custom.text
    assert custom.json()["temporary_password"] is None
    assert db.get(User, custom.json()["id"]).email == "xodim@example.test"
    assert create({"login": "bad.email", "full_name": "Bad Email", "email": "xodim"}).status_code == 422
    assert sign_in(client, "tayinlangan", "Assigned2026").status_code == 200

    assert create({"login": "yangi.xodim", "full_name": "Duplicate"}).status_code == 409
    assert create({"login": "weak.pass", "password": "short", "full_name": "Weak Pass"}).status_code == 422
    assert create({"login": "esc.admin", "full_name": "Escalated", "role": "system_administrator"}).status_code == 403
    assert create({"login": "blocked.by.role", "full_name": "Blocked"}, by=employee_headers).status_code == 403


def test_admin_form_takes_only_administrators(client, db):
    admin, employee = staff(db, "super_administrator"), staff(db)
    db.commit()

    def via(audience, login, password=PASSWORD):
        return client.post("/api/v1/auth/login", json={"login": login, "password": password, "device_id": "qa", "audience": audience})

    assert via("employee", employee.login).status_code == 200
    assert via("admin", admin.login).json()["mfa_required"]
    assert via("employee", admin.login).json()["mfa_required"]
    assert via("admin", employee.login).json()["detail"]["code"] == "ADMIN_ROLE_REQUIRED"
    # The role is not revealed to someone who does not know the password.
    assert via("admin", employee.login, "notogri1").json()["detail"]["code"] == "invalid_credentials"


def test_evaluation_copy_can_sign_administrators_in_without_a_code(client, db, monkeypatch):
    admin = staff(db, "super_administrator")
    db.commit()
    monkeypatch.setattr(settings, "admin_mfa_required", False)
    tokens = sign_in(client, admin.login).json()
    assert client.get("/api/v1/admin/users", headers=bearer(tokens)).status_code == 200
    renewed = client.post("/api/v1/auth/refresh", json={"refresh_token": tokens["refresh_token"]})
    assert renewed.status_code == 200, renewed.text
    # Once codes are required again, a session without one ends.
    monkeypatch.setattr(settings, "admin_mfa_required", True)
    assert client.get("/api/v1/admin/users", headers=bearer(renewed.json())).status_code == 403


def test_device_logout_revokes_access_and_refresh(client):
    tokens = apply(client)[1].json()
    assert client.post("/api/v1/auth/logout", headers=bearer(tokens)).status_code == 200
    assert client.get("/api/v1/users/me", headers=bearer(tokens)).status_code == 401
    assert client.post("/api/v1/auth/refresh", json={"refresh_token": tokens["refresh_token"]}).status_code == 401


def test_expired_challenge_cleanup_preserves_active_authentication(db, monkeypatch):
    from contextlib import contextmanager
    from app import worker

    @contextmanager
    def session():
        yield db

    monkeypatch.setattr(worker, "SessionLocal", session)
    user = staff(db)
    expired = MFAChallenge(user_id=user.id, expires_at=utcnow() - timedelta(seconds=1))
    active = MFAChallenge(user_id=user.id, expires_at=utcnow() + timedelta(minutes=5))
    db.add_all([expired, active])
    db.commit()
    assert worker.expire_auth_challenges() >= 1
    assert db.get(MFAChallenge, expired.id) is None
    assert db.get(MFAChallenge, active.id) is not None


def operator(db, monkeypatch, capsys, *arguments):
    from contextlib import nullcontext
    from app import cli

    monkeypatch.setattr(cli, "SessionLocal", lambda: nullcontext(db))
    monkeypatch.setattr("sys.argv", ["app.cli", *arguments])
    cli.main()
    return json.loads(capsys.readouterr().out)


def test_operator_can_choose_the_administrator_password(client, db, monkeypatch, capsys):
    import io

    login = new_login()
    def typed(value):
        monkeypatch.setattr("sys.stdin", io.StringIO(value + "\n"))
    typed("abcdefg")
    with pytest.raises(SystemExit):
        operator(db, monkeypatch, capsys, "create-admin", "--login", login, "--name", "SINTETIK Admin", "--synthetic", "--ask-password")
    typed("abc1234")
    created = operator(db, monkeypatch, capsys, "create-admin", "--login", login, "--name", "SINTETIK Admin", "--synthetic", "--ask-password")
    assert "abc1234" not in json.dumps(created)
    assert sign_in(client, login, "abc1234").json()["mfa_setup_required"]
    typed("boshqa-parol-9")
    operator(db, monkeypatch, capsys, "reset-password", "--login", login, "--ask-password")
    assert sign_in(client, login, "abc1234").status_code == 401
    assert sign_in(client, login, "boshqa-parol-9").status_code == 200


def test_operator_creates_and_recovers_an_administrator(client, db, monkeypatch, capsys):
    login = new_login()
    created = operator(db, monkeypatch, capsys, "create-admin", "--login", login, "--name", "SINTETIK Admin", "--synthetic")
    limited = sign_in(client, login, created["temporary_password"])
    assert limited.status_code == 200 and limited.json()["mfa_setup_required"]
    user = db.get(User, created["id"])
    user.mfa_enabled = True
    db.commit()
    recovered = operator(db, monkeypatch, capsys, "reset-password", "--login", login, "--reset-mfa")
    assert sign_in(client, login, created["temporary_password"]).status_code == 401
    assert sign_in(client, login, recovered["temporary_password"]).json()["mfa_setup_required"]
