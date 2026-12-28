from datetime import UTC, date, datetime
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select

from app.api.infrastructure import Actor, Db
from app.core.policy import require_permission
from app.models import HydrantMeasurement, Inspection, MaintenanceRecord
from app.services.idempotency import payload_digest, previous_result, remember_result
from app.services.registry import STATES, as_json, audit, authorized_object, user_names, visible_object_ids

router = APIRouter(tags=["Inspections"])


class InspectionCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    object_id: str
    condition: str = Field(min_length=2, max_length=80)
    notes: str | None = Field(default=None, max_length=10000)
    operational_status: str = "unknown"
    inspected_at: datetime | None = None
    next_inspection_date: date | None = None
    measurements: dict[str, Any] = Field(default_factory=dict)


def inspection_dicts(db, rows):
    names = user_names(db, [row.inspector_id for row in rows])
    fields = ("id", "object_id", "inspector_id", "inspected_at", "condition", "operational_status", "notes",
              "next_inspection_date", "measurements", "created_at")
    return [{**{key: as_json(getattr(row, key)) for key in fields}, "inspector_name": names.get(row.inspector_id, "")}
            for row in rows]


@router.post("/inspections", status_code=201)
def add_inspection(body: InspectionCreate, db: Db, user: Actor, idempotency_key: UUID | None = Header(default=None)):
    require_permission(user, "inspections.create", db)
    digest = payload_digest("inspection", body.model_dump(mode="json"))
    if idempotency_key:
        previous = previous_result(db, user.id, idempotency_key, digest)
        if previous is not None:
            row = db.get(Inspection, previous.get("inspection_id") or "")
            if row is None:
                raise HTTPException(410, "Avvalgi tekshiruv o‘chirilgan")
            authorized_object(db, user, row.object_id)
            return inspection_dicts(db, [row])[0]
    obj = authorized_object(db, user, body.object_id, permission="inspections.create")
    if body.operational_status not in STATES:
        raise HTTPException(422, "Obyekt holati noto‘g‘ri")
    measured_at = body.inspected_at or datetime.now(UTC)
    if measured_at.tzinfo is None:
        raise HTTPException(422, "Tekshiruv vaqtida vaqt zonasi majburiy")
    measurements = body.measurements
    if measurements:
        from app.services.passports import validate_passport
        measurements = validate_passport(obj.category_id, {**measurements, "measurement_date": measured_at.isoformat()})
    row = Inspection(object_id=obj.id, inspector_id=user.id, inspected_at=measured_at,
                     condition=body.condition, operational_status=body.operational_status, notes=body.notes,
                     next_inspection_date=body.next_inspection_date, measurements=measurements)
    db.add(row)
    db.flush()
    if "hydrant" in obj.category_id and measurements:
        db.add(HydrantMeasurement(object_id=obj.id, pressure_kpa=measurements.get("measured_pressure_kpa"),
                                 flow_lps=measurements.get("flow_lps"), measured_at=measured_at,
                                 method=measurements.get("measurement_method") or "inspection", measured_by=user.id))
    if idempotency_key:
        remember_result(db, user.id, idempotency_key, digest, {"inspection_id": row.id})
    audit(db, user, "inspection.create", row.id)
    db.commit()
    return inspection_dicts(db, [row])[0]


@router.get("/infrastructure/{object_id}/inspections")
def inspections(object_id: str, db: Db, user: Actor):
    authorized_object(db, user, object_id)
    rows = db.scalars(select(Inspection).where(Inspection.object_id == object_id).order_by(Inspection.inspected_at.desc())).all()
    return {"items": inspection_dicts(db, rows), "total": len(rows)}


@router.get("/inspections")
def all_inspections(db: Db, user: Actor):
    require_permission(user, "infrastructure.read", db)
    ids = visible_object_ids(db, user)
    rows = db.scalars(select(Inspection).where(Inspection.object_id.in_(ids)).order_by(Inspection.inspected_at.desc()).limit(200)).all()
    return {"items": inspection_dicts(db, rows), "total": len(rows)}


class MaintenanceCreate(BaseModel):
    description: str = Field(min_length=5, max_length=10000)
    performed_at: datetime
    status: str = Field(default="completed", max_length=50)


@router.post("/infrastructure/{object_id}/maintenance", status_code=201)
def add_maintenance(object_id: str, body: MaintenanceCreate, db: Db, user: Actor):
    require_permission(user, "inspections.create", db)
    authorized_object(db, user, object_id, permission="inspections.create")
    if body.performed_at.tzinfo is None:
        raise HTTPException(422, "Vaqt zonasi majburiy")
    row = MaintenanceRecord(object_id=object_id, performed_by=user.id, performed_at=body.performed_at,
                            description=body.description, status=body.status)
    db.add(row)
    db.flush()
    audit(db, user, "maintenance.create", row.id)
    db.commit()
    return {key: as_json(getattr(row, key)) for key in ("id", "object_id", "performed_at", "description", "status")}


@router.get("/infrastructure/{object_id}/maintenance")
def maintenance(object_id: str, db: Db, user: Actor):
    authorized_object(db, user, object_id)
    rows = db.scalars(select(MaintenanceRecord).where(MaintenanceRecord.object_id == object_id).order_by(MaintenanceRecord.performed_at.desc())).all()
    return {"items": [{key: as_json(getattr(row, key)) for key in ("id", "object_id", "performed_by", "performed_at", "description", "status")} for row in rows], "total": len(rows)}
