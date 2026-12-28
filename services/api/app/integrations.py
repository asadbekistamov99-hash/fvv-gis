"""Connected providers. Development authentication never calls these functions."""

from functools import lru_cache

import httpx

from app.core.config import settings


class GoogleUnavailable(Exception):
    """Google's signing keys could not be fetched."""


def verify_google_credential(credential: str) -> dict:
    """Return the claims of an ID token that Google issued to this application, or raise ValueError."""
    from google.auth.exceptions import GoogleAuthError, TransportError
    from google.auth.transport.requests import Request
    from google.oauth2 import id_token

    fetch = Request()
    try:
        return id_token.verify_oauth2_token(
            credential, lambda *args, **kwargs: fetch(*args, **{**kwargs, "timeout": 10}),
            settings.google_client_id, clock_skew_in_seconds=10,
        )
    except TransportError:
        raise GoogleUnavailable from None
    except GoogleAuthError as problem:
        raise ValueError(str(problem)) from None


@lru_cache(maxsize=1)
def _firebase_credentials():
    from google.oauth2 import service_account

    if not settings.firebase_credentials_path:
        raise RuntimeError("Firebase credentials are not configured")
    return service_account.Credentials.from_service_account_file(
        settings.firebase_credentials_path,
        scopes=["https://www.googleapis.com/auth/firebase.messaging"],
    )


def send_push_message(
    token: str,
    notification_id: str,
    *,
    public_title: str | None = None,
    public_body: str | None = None,
) -> bool:
    """Return False for a permanently invalid token; transient failures remain retryable."""
    from google.auth.transport.requests import Request

    credentials = _firebase_credentials()
    if not credentials.valid:
        credentials.refresh(Request())
    message = {
        "token": token,
        "notification": {
            "title": public_title or "Yangi bildirishnoma",
            "body": public_body or "Tafsilotlarni ilovada ko‘ring.",
        },
        "data": {"notification_id": notification_id},
        "android": {"priority": "normal", "ttl": "3600s"},
    }
    with httpx.Client(timeout=20) as client:
        response = client.post(
            f"https://fcm.googleapis.com/v1/projects/{credentials.project_id}/messages:send",
            headers={"Authorization": f"Bearer {credentials.token}"},
            json={"message": message},
        )
    if response.status_code in {400, 404}:
        try:
            details = response.json().get("error", {}).get("details", [])
            if any(detail.get("errorCode") == "UNREGISTERED" for detail in details):
                return False
        except (ValueError, TypeError):
            pass
    if response.is_error:
        raise RuntimeError(f"Push provider failed with HTTP {response.status_code}")
    return True
