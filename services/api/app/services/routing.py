"""Road routes from the OSRM service. A route is never invented when it does not answer."""
from __future__ import annotations

import httpx
from fastapi import HTTPException

from app.core.config import settings
from app.services.geometry import validate_geometry

# A road farther away than this does not lead to the point; OSRM would otherwise pick the nearest one anywhere.
MAX_DISTANCE_TO_ROAD_M = 5000


def road_distances(origin: tuple[float, float], destinations: list[tuple[float, float]]) -> list[dict | None]:
    """Road distance and driving time from one point to each of the others; None where no road leads."""
    coordinates = ";".join(f"{lon},{lat}" for lon, lat in [origin, *destinations])
    try:
        with httpx.Client(timeout=8) as client:
            response = client.get(f"{settings.osrm_url.rstrip('/')}/table/v1/driving/{coordinates}",
                                  params={"sources": "0", "destinations": ";".join(str(i + 1) for i in range(len(destinations))),
                                          "annotations": "distance,duration"})
            if response.status_code != 400:
                response.raise_for_status()
            result = response.json()
        if result.get("code") in {"NoTable", "NoSegment"}:
            return [None] * len(destinations)
        if result.get("code") != "Ok":
            raise ValueError("No authorized routing result")
        if result["sources"][0]["distance"] > MAX_DISTANCE_TO_ROAD_M:
            return [None] * len(destinations)
        return [None if distance is None or duration is None or place["distance"] > MAX_DISTANCE_TO_ROAD_M
                else {"distance_m": distance, "duration_s": duration}
                for distance, duration, place in zip(result["distances"][0], result["durations"][0],
                                                     result["destinations"], strict=True)]
    except (httpx.HTTPError, ValueError, KeyError, IndexError, TypeError) as exc:
        raise HTTPException(503, {"code": "ROUTING_UNAVAILABLE",
                                  "message": "Yo‘l masofasini hisoblash xizmati hozir mavjud emas."}) from exc


def road_route(origin: tuple[float, float], destination: tuple[float, float]) -> dict:
    """The fastest car route between two (longitude, latitude) points."""
    coordinates = f"{origin[0]},{origin[1]};{destination[0]},{destination[1]}"
    try:
        with httpx.Client(timeout=20) as client:
            response = client.get(f"{settings.osrm_url.rstrip('/')}/route/v1/driving/{coordinates}",
                                  params={"overview": "full", "geometries": "geojson", "steps": "true",
                                          "radiuses": f"{MAX_DISTANCE_TO_ROAD_M};{MAX_DISTANCE_TO_ROAD_M}"})
            if response.status_code != 400:
                response.raise_for_status()
            result = response.json()
        if result.get("code") in {"NoRoute", "NoSegment"}:
            raise HTTPException(422, {"code": "NO_ROAD", "message": "Bu nuqtalar orasida avtomobil yo‘li topilmadi"})
        if result.get("code") != "Ok" or not result.get("routes"):
            raise ValueError("No authorized routing result")
        route = result["routes"][0]
        return {
            "geometry": validate_geometry(route["geometry"], ["LineString"]),
            "steps": [{"name": step.get("name", ""), "distance_m": step.get("distance"), "duration_s": step.get("duration"),
                       "maneuver": step.get("maneuver", {})} for leg in route["legs"] for step in leg.get("steps", [])],
            "distance_m": route["distance"], "duration_s": route["duration"], "source_date": settings.osrm_source_date,
        }
    except (httpx.HTTPError, ValueError, KeyError) as exc:
        raise HTTPException(503, {"code": "ROUTING_UNAVAILABLE",
                                  "message": "Xususiy marshrut xizmati hozir mavjud emas. Soxta marshrut yaratilmaydi."}) from exc
