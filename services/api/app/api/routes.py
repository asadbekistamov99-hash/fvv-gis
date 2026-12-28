from __future__ import annotations

from datetime import timedelta
from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from shapely.geometry import shape

from app.api.infrastructure import Actor, Db
from app.core.config import settings
from app.core.policy import can_access, require_permission
from app.models import ApprovedRoute, Notification
from app.services.geometry import validate_geometry
from app.services.routing import road_distances, road_route
from app.services.registry import as_json, audit, authorized_object, now, user_names, visible_data

router = APIRouter(tags=["Approved navigation"])


class RouteRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    destination_object_id: str
    origin: dict[str, Any]


class Position(BaseModel):
    """A place in or next to Uzbekistan, the area the road data covers."""
    model_config = ConfigDict(extra="forbid")
    lat: float = Field(ge=36.5, le=46)
    lon: float = Field(ge=55, le=74)


class DirectionsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    origin: Position
    destination: Position


@router.post("/public/directions")
def directions(body: DirectionsRequest):
    """Ordinary road directions for the map. Unlike an approved route, nobody has checked them and nothing is stored."""
    return road_route((body.origin.lon, body.origin.lat), (body.destination.lon, body.destination.lat))


class DistancesRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    origin: Position
    destinations: list[Position] = Field(min_length=1, max_length=10)


@router.post("/public/road-distances")
def distances(body: DistancesRequest):
    """How far each place is by road, in the order asked; the map uses it to find the nearest hydrant to a fire."""
    return {"items": road_distances((body.origin.lon, body.origin.lat), [(p.lon, p.lat) for p in body.destinations]),
            "source_date": settings.osrm_source_date}


def route_dict(db, user, row, obj):
    data = {key: as_json(getattr(row, key)) for key in ("id", "requested_by", "destination_object_id", "geometry", "steps",
        "distance_m", "duration_s", "status", "approved_by", "expires_at", "source_date", "version", "created_at")}
    if row.status == "approved" and row.expires_at and row.expires_at <= now():
        data["status"] = "expired"
    names = user_names(db, [row.requested_by, row.approved_by])
    destination = visible_data(db, user, obj)
    return {**data, "destination_name": f"{destination['code']} · {destination['name']}",
            "requested_by_name": names.get(row.requested_by, ""), "approved_by_name": names.get(row.approved_by)}


def notify_requester(db, user, row, title: str, body: str):
    if row.requested_by == user.id:
        return None
    note = Notification(user_id=row.requested_by, title=title, body=body, kind="route_update", target_id=row.id, is_public=False)
    db.add(note)
    db.flush()
    return note.id


def deliver(note_id: str | None):
    if note_id:
        from app.worker import enqueue_notification
        enqueue_notification(note_id)


@router.post("/routes", status_code=201)
def request_route(body: RouteRequest, db: Db, user: Actor):
    require_permission(user, "infrastructure.read", db)
    obj = authorized_object(db, user, body.destination_object_id)
    data = visible_data(db, user, obj)
    if not obj.published_revision_id:
        raise HTTPException(409, "Faqat tasdiqlangan operativ obyektga marshrut tuziladi")
    origin = validate_geometry(body.origin, ["Point"])["coordinates"]
    destination = shape(data["geometry"]).representative_point()
    route = road_route(origin, (destination.x, destination.y))
    row = ApprovedRoute(requested_by=user.id, destination_object_id=obj.id, status="pending", **route)
    db.add(row)
    db.flush()
    audit(db, user, "route.request", row.id)
    db.commit()
    return route_dict(db, user, row, obj)


@router.get("/routes")
def list_routes(db: Db, user: Actor):
    require_permission(user, "infrastructure.read", db)
    rows = db.scalars(select(ApprovedRoute).order_by(ApprovedRoute.created_at.desc()).limit(200)).all()
    items = []
    for row in rows:
        try:
            obj = authorized_object(db, user, row.destination_object_id)
        except HTTPException:
            continue
        if row.requested_by == user.id or can_access(db, user, obj, permission="routes.approve"):
            items.append(route_dict(db, user, row, obj))
    return {"items": items, "total": len(items)}


@router.get("/routes/{route_id}")
def get_route(route_id: str, db: Db, user: Actor):
    row = db.get(ApprovedRoute, route_id)
    if row is None:
        raise HTTPException(404, "Marshrut topilmadi")
    obj = authorized_object(db, user, row.destination_object_id)
    if row.requested_by != user.id and not can_access(db, user, obj, permission="routes.approve"):
        raise HTTPException(404, "Marshrut topilmadi")
    return route_dict(db, user, row, obj)


@router.post("/routes/{route_id}/approve")
def approve_route(route_id: str, db: Db, user: Actor):
    require_permission(user, "routes.approve", db)
    row = db.get(ApprovedRoute, route_id, with_for_update=True)
    if row is None:
        raise HTTPException(404, "Marshrut topilmadi")
    obj = authorized_object(db, user, row.destination_object_id, permission="routes.approve")
    if row.requested_by == user.id:
        raise HTTPException(403, "Marshrutni boshqa vakolatli rahbar tasdiqlashi kerak")
    if row.status != "pending":
        raise HTTPException(409, "Marshrut allaqachon ko‘rib chiqilgan")
    if row.source_date == "unknown":
        raise HTTPException(409, "Marshrut manbasi sanasi sozlanmaguncha tasdiqlab bo‘lmaydi")
    row.status, row.approved_by = "approved", user.id
    row.expires_at = now() + timedelta(hours=settings.offline_lease_hours)
    row.version += 1
    note_id = notify_requester(db, user, row, "Marshrut tasdiqlandi", "Siz so‘ragan marshrutdan endi foydalanish mumkin.")
    audit(db, user, "route.approve", row.id)
    db.commit()
    deliver(note_id)
    return route_dict(db, user, row, obj)


@router.post("/routes/{route_id}/withdraw")
def withdraw_route(route_id: str, db: Db, user: Actor):
    require_permission(user, "routes.approve", db)
    row = db.get(ApprovedRoute, route_id, with_for_update=True)
    if row is None:
        raise HTTPException(404, "Marshrut topilmadi")
    obj = authorized_object(db, user, row.destination_object_id, permission="routes.approve")
    if row.status == "withdrawn":
        raise HTTPException(409, "Marshrut allaqachon bekor qilingan")
    row.status, row.expires_at = "withdrawn", now()
    row.version += 1
    note_id = notify_requester(db, user, row, "Marshrut bekor qilindi", "Siz so‘ragan marshrutdan foydalanmang.")
    audit(db, user, "route.withdraw", row.id)
    db.commit()
    deliver(note_id)
    return route_dict(db, user, row, obj)
