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

const GOOD_ACCURACY_M = 5;
const MEASURE_TIME_MS = 20_000;

/**
 * Follows the position until it is accurate to a few metres or the time is up, and resolves to the
 * most accurate one seen. The first position a phone gives is often tens of metres off.
 */
export function measureLocation(onProgress: (accuracyMeters: number) => void): Promise<LocationFix | null> {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      resolve(null);
      return;
    }
    let best: LocationFix | null = null;
    const finish = () => {
      window.clearTimeout(timer);
      navigator.geolocation.clearWatch(watchId);
      resolve(best);
    };
    const timer = window.setTimeout(finish, MEASURE_TIME_MS);
    const watchId = navigator.geolocation.watchPosition(
      ({ coords }) => {
        if (best && coords.accuracy >= best.accuracyMeters) return;
        best = {
          point: { lat: coords.latitude, lon: coords.longitude },
          accuracyMeters: coords.accuracy,
        };
        onProgress(coords.accuracy);
        if (coords.accuracy <= GOOD_ACCURACY_M) finish();
      },
      (error) => {
        if (error.code === error.PERMISSION_DENIED) finish();
      },
      { enableHighAccuracy: true, maximumAge: 0 }
    );
  });
}
