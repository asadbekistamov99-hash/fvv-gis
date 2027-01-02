import { AppLocale, GeoPoint } from '../types/gis';

export interface LocationFix {
  point: GeoPoint;
  accuracyMeters: number;
}

export type GpsFailureReason =
  | 'permission_denied'
  | 'position_unavailable'
  | 'timeout'
  | 'unsupported';

export type GpsSource = 'gps_high' | 'network_low';

export type DetailedLocationResult =
  | { ok: true; fix: LocationFix; source: GpsSource }
  | { ok: false; reason: GpsFailureReason };

const HIGH_ACCURACY_TIMEOUT_MS = 8_000;
const LOW_ACCURACY_TIMEOUT_MS = 10_000;
const OVERALL_TIMEOUT_MS = 25_000;

function mapPositionError(err: GeolocationPositionError): GpsFailureReason {
  if (err.code === err.PERMISSION_DENIED) return 'permission_denied';
  if (err.code === err.TIMEOUT) return 'timeout';
  return 'position_unavailable';
}

function getSinglePosition(
  options: PositionOptions
): Promise<{ ok: true; fix: LocationFix } | { ok: false; reason: GpsFailureReason }> {
  return new Promise((resolve) => {
    const overallTimer = window.setTimeout(
      () => resolve({ ok: false, reason: 'timeout' }),
      OVERALL_TIMEOUT_MS
    );
    const finish = (
      result: { ok: true; fix: LocationFix } | { ok: false; reason: GpsFailureReason }
    ) => {
      window.clearTimeout(overallTimer);
      resolve(result);
    };
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        finish({
          ok: true,
          fix: {
            point: { lat: pos.coords.latitude, lon: pos.coords.longitude },
            accuracyMeters: pos.coords.accuracy,
          },
        }),
      (err) => finish({ ok: false, reason: mapPositionError(err) }),
      options
    );
  });
}

/**
 * Two-stage real browser location: tries high-accuracy GPS first, then falls back to
 * Wi-Fi/network triangulation when GPS is unavailable or slow (common on laptops/indoors).
 * Never substitutes a made-up coordinate.
 */
export async function requestBrowserLocation(): Promise<DetailedLocationResult> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return { ok: false, reason: 'unsupported' };
  }
  const high = await getSinglePosition({
    enableHighAccuracy: true,
    timeout: HIGH_ACCURACY_TIMEOUT_MS,
    maximumAge: 30_000,
  });
  if (high.ok) {
    return { ok: true, fix: high.fix, source: 'gps_high' };
  }
  if (high.reason === 'permission_denied') {
    return { ok: false, reason: 'permission_denied' };
  }
  const low = await getSinglePosition({
    enableHighAccuracy: false,
    timeout: LOW_ACCURACY_TIMEOUT_MS,
    maximumAge: 60_000,
  });
  if (low.ok) {
    return { ok: true, fix: low.fix, source: 'network_low' };
  }
  return { ok: false, reason: low.reason };
}

export function getGpsErrorMessage(reason: GpsFailureReason, locale: AppLocale): string {
  switch (reason) {
    case 'permission_denied':
      return locale === 'ru'
        ? 'Доступ к геолокации запрещён браузером или рамкой просмотра. Разрешите доступ или укажите точку на карте вручную.'
        : locale === 'en'
        ? 'Location access is blocked by the browser or preview frame. Allow access or pick your point manually on the map.'
        : 'Brauzer yoki oyna joylashuvga ruxsat bermadi. Ruxsatni yoqing yoki xaritadan nuqtani qo‘lda belgilang.';
    case 'timeout':
      return locale === 'ru'
        ? 'Время определения местоположения истекло. Повторите попытку или выберите точку на карте.'
        : locale === 'en'
        ? 'Location request timed out. Retry or pick your point manually on the map.'
        : 'Joylashuvni aniqlash vaqti tugadi. Qayta urinib ko‘ring yoki xaritadan nuqtani qo‘lda tanlang.';
    case 'unsupported':
      return locale === 'ru'
        ? 'Этот браузер не поддерживает геолокацию. Выберите точку на карте вручную.'
        : locale === 'en'
        ? 'This browser does not support geolocation. Pick your point manually on the map.'
        : 'Bu brauzer joylashuvni aniqlashni qo‘llab-quvvatlamaydi. Xaritadan nuqtani qo‘lda belgilang.';
    default:
      return locale === 'ru'
        ? 'Не удалось получить сигнал GPS/Wi-Fi. Попробуйте снова или укажите точку на карте вручную.'
        : locale === 'en'
        ? 'Could not obtain a GPS/Wi-Fi location fix. Retry or pick your point manually on the map.'
        : 'GPS/Wi‑Fi signali topilmadi. Qayta urinib ko‘ring yoki xaritadan nuqtani qo‘lda belgilang.';
  }
}

/** Backwards-compatible helper returning null when no real position is available. */
export async function requestBrowserGpsFix(): Promise<LocationFix | null> {
  const result = await requestBrowserLocation();
  return result.ok ? result.fix : null;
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
