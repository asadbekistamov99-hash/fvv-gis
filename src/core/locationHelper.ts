import { GeoPoint } from '../types/gis';

export interface LocationFix {
  point: GeoPoint;
  accuracyMeters: number;
}

const POSITION_TIMEOUT_MS = 10_000;
// Covers a permission prompt the user never answers; the browser's own timeout excludes that wait.
const OVERALL_TIMEOUT_MS = 30_000;

/** Resolves to null when no real position is available; callers must never substitute a made-up point. */
export function requestBrowserGpsFix(): Promise<LocationFix | null> {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      resolve(null);
      return;
    }
    const overallTimer = window.setTimeout(() => resolve(null), OVERALL_TIMEOUT_MS);
    const finish = (fix: LocationFix | null) => {
      window.clearTimeout(overallTimer);
      resolve(fix);
    };
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        finish({
          point: { lat: pos.coords.latitude, lon: pos.coords.longitude },
          accuracyMeters: pos.coords.accuracy,
        }),
      () => finish(null),
      { enableHighAccuracy: true, timeout: POSITION_TIMEOUT_MS, maximumAge: 30_000 }
    );
  });
}
