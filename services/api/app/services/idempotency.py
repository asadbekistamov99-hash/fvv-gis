"""Recognizes a repeated creation, so a request whose answer was lost is not carried out twice."""
import hashlib
import json
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.models import SyncOperation


def payload_digest(kind: str, payload: dict) -> str:
    return hashlib.sha256((f"{kind}:" + json.dumps(payload, sort_keys=True, allow_nan=False)).encode()).hexdigest()


def previous_result(db: Session, user_id: str, key: UUID, digest: str) -> dict | None:
    """The stored result of this key, or None after locking the key until the transaction ends."""
    lock_key = int.from_bytes(hashlib.sha256(f"{user_id}:{key}".encode()).digest()[:8], "big", signed=True)
    db.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": lock_key})
    previous = db.scalar(select(SyncOperation).where(SyncOperation.user_id == user_id,
                                                     SyncOperation.operation_id == str(key)))
    if previous is None:
        return None
    if previous.payload_hash != digest:
        raise HTTPException(409, {"code": "IDEMPOTENCY_MISMATCH", "message": "Identifikator boshqa mazmun bilan qayta ishlatilgan"})
    return previous.result


def remember_result(db: Session, user_id: str, key: UUID, digest: str, result: dict) -> None:
    db.add(SyncOperation(user_id=user_id, operation_id=str(key), payload_hash=digest, result=result, status="success"))
