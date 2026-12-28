import { callApi } from '../core/apiClient';
import { GeoUtils } from '../core/geoUtils';
import { RoadDistance } from '../core/nearestHydrant';
import { RouteStep } from '../core/routeSteps';
import { GeoPoint, GisRegistryItem } from '../types/gis';

export interface RoadDirections {
  points: GeoPoint[];
  steps: RouteStep[];
  distanceM: number;
  durationS: number;
  /** Date of the road data, or "unknown". */
  sourceDate: string;
}

/** The fastest car route on real roads, from the server's routing service. */
export async function loadDirections(origin: GeoPoint, destination: GeoPoint): Promise<RoadDirections> {
  const point = ({ lat, lon }: GeoPoint) => ({ lat, lon });
  const route = await callApi<{
    geometry: { coordinates: [number, number][] };
    steps: RouteStep[];
    distance_m: number;
    duration_s: number;
    source_date: string;
  }>('/public/directions', {
    method: 'POST',
    body: { origin: point(origin), destination: point(destination) },
  });
  return {
    points: route.geometry.coordinates.map(([lon, lat]) => ({ lat, lon })),
    steps: route.steps,
    distanceM: route.distance_m,
    durationS: route.duration_s,
    sourceDate: route.source_date,
  };
}

const HAZARD_DISTANCE_M = 150;

/** Registered objects out of order next to the road. */
export function hazardsAlong(
  points: GeoPoint[],
  markers: GisRegistryItem[],
  destinationId: string
): GisRegistryItem[] {
  return markers.filter(
    (m) =>
      m.id !== destinationId &&
      (m.operationalStatus === 'faulty' || m.operationalStatus === 'temporarily_unavailable') &&
      GeoUtils.distanceFromLineMeters(m.markerCoordinate, points) <= HAZARD_DISTANCE_M
  );
}

/** Distances by road from one place to each of the others, in the same order; null where no road leads. */
export async function loadRoadDistances(
  origin: GeoPoint,
  destinations: GeoPoint[]
): Promise<(RoadDistance | null)[]> {
  const point = ({ lat, lon }: GeoPoint) => ({ lat, lon });
  const { items } = await callApi<{ items: ({ distance_m: number; duration_s: number } | null)[] }>(
    '/public/road-distances',
    { method: 'POST', body: { origin: point(origin), destinations: destinations.map(point) } }
  );
  return items.map((item) => item && { distanceM: item.distance_m, durationS: item.duration_s });
}
