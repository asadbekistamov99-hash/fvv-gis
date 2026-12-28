import { GeoPoint, GisRegistryItem } from '../types/gis';
import { GeoUtils } from './geoUtils';

/** The most places the server measures in one request. */
const CANDIDATES = 10;
const CLOSED_LIFECYCLES = new Set(['archived', 'rejected']);

export interface RoadDistance {
  distanceM: number;
  durationS: number;
}

export interface HydrantOption {
  marker: GisRegistryItem;
  straightM: number;
  /** Null while unknown, and where no road leads to the hydrant. */
  road: RoadDistance | null;
}

export interface HydrantSearch {
  /** Working hydrants, the closest in a straight line first. */
  options: HydrantOption[];
  /** Hydrants closer than the first option that cannot be relied on. */
  skipped: GisRegistryItem[];
}

export function findHydrants(fire: GeoPoint, markers: GisRegistryItem[]): HydrantSearch {
  const hydrants = markers
    .filter((m) => m.categoryId === 'fire_hydrant' && !CLOSED_LIFECYCLES.has(m.lifecycle))
    .map((marker) => ({
      marker,
      straightM: GeoUtils.distanceMeters(fire, marker.markerCoordinate),
      road: null,
    }))
    .sort((a, b) => a.straightM - b.straightM);
  const options = hydrants.filter((h) => h.marker.operationalStatus === 'working').slice(0, CANDIDATES);
  const limit = options[0]?.straightM ?? Infinity;
  const skipped = hydrants
    .filter((h) => h.marker.operationalStatus !== 'working' && h.straightM < limit)
    .slice(0, 3)
    .map((h) => h.marker);
  return { options, skipped };
}

/** The shortest road first; hydrants no road leads to come last, the closest of them first. */
export function rankByRoad(options: HydrantOption[], roads: (RoadDistance | null)[]): HydrantOption[] {
  return options
    .map((option, i) => ({ ...option, road: roads[i] ?? null }))
    .sort(
      (a, b) =>
        (a.road?.distanceM ?? Infinity) - (b.road?.distanceM ?? Infinity) || a.straightM - b.straightM
    );
}
