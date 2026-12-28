"""Provider boundary checks use intercepted HTTP; no push is sent."""
from types import SimpleNamespace

import httpx

from app import integrations


def test_restricted_push_contains_only_generic_text_and_opaque_notification_id(monkeypatch):
    captured = []
    original_client = httpx.Client

    def receive(request):
        import json
        captured.append(json.loads(request.content))
        return httpx.Response(200, json={"name": "projects/test/messages/1"})

    monkeypatch.setattr(integrations, "_firebase_credentials", lambda: SimpleNamespace(
        valid=True, project_id="test-project", token="access-token",
    ))
    monkeypatch.setattr(integrations.httpx, "Client", lambda **kwargs: original_client(
        transport=httpx.MockTransport(receive), **kwargs,
    ))
    assert integrations.send_push_message("device-token", "opaque-id")
    message = captured[0]["message"]
    assert message["data"] == {"notification_id": "opaque-id"}
    assert message["notification"]["title"] == "Yangi bildirishnoma"
    assert "geometry" not in message and "target_id" not in message["data"]
