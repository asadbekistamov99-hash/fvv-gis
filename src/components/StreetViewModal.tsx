import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import { AlertTriangle, MapPin, X } from 'lucide-react';
import { GeoUtils } from '../core/geoUtils';
import { L10n } from '../core/localization';
import { AppLocale, GeoPoint, GisRegistryItem } from '../types/gis';

interface StreetViewModalProps {
  /** Null while closed. */
  point: GeoPoint | null;
  locale: AppLocale;
  markers: GisRegistryItem[];
  onCenterOnPoint: (pt: GeoPoint) => void;
  onPinEmergencyHere: (pt: GeoPoint) => void;
  onSelectMarker: (marker: GisRegistryItem) => void;
  onClose: () => void;
}

interface GoogleStreetViewHostProps {
  point: GeoPoint;
  onResolved: (hasGoogleImagery: boolean) => void;
}

const GoogleStreetViewHost: React.FC<GoogleStreetViewHostProps> = ({
  point,
  onResolved,
}) => {
  const streetViewLib = useMapsLibrary('streetView');
  const containerRef = useRef<HTMLDivElement | null>(null);
  const panoInstanceRef = useRef<google.maps.StreetViewPanorama | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!streetViewLib || !containerRef.current) return;

    const sv = new streetViewLib.StreetViewService();
    sv.getPanorama({
      location: { lat: point.lat, lng: point.lon },
      radius: 2500,
      preference: streetViewLib.StreetViewPreference.NEAREST,
      source: streetViewLib.StreetViewSource.DEFAULT,
    })
      .then((res) => {
        if (cancelled || !containerRef.current) return;
        const panoId = res?.data?.location?.pano;
        if (!panoId) {
          onResolved(false);
          return;
        }
        onResolved(true);
        if (!panoInstanceRef.current) {
          panoInstanceRef.current = new streetViewLib.StreetViewPanorama(
            containerRef.current,
            {
              pano: panoId,
              pov: { heading: 0, pitch: 0 },
              visible: true,
              addressControl: true,
              linksControl: true,
              panControl: true,
              zoomControl: true,
              fullscreenControl: false,
              enableCloseButton: false,
              motionTracking: false,
            }
          );
        } else {
          panoInstanceRef.current.setPano(panoId);
          panoInstanceRef.current.setPov({ heading: 0, pitch: 0 });
          panoInstanceRef.current.setVisible(true);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const msg = String(err ?? '');
        if (msg.includes('OVER_QUERY_LIMIT') || msg.includes('RESOURCE_EXHAUSTED')) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        onResolved(false);
      });

    return () => {
      cancelled = true;
    };
  }, [streetViewLib, point.lat, point.lon, onResolved]);

  return (
    <div
      ref={containerRef}
      data-testid="google_street_view_pano"
      className="w-full h-full min-h-[240px]"
    />
  );
};

/** Google's street panoramas near a point; offered only where a Google Maps key is configured. */
export const StreetViewModal: React.FC<StreetViewModalProps> = ({
  point,
  locale,
  markers,
  onCenterOnPoint,
  onPinEmergencyHere,
  onSelectMarker,
  onClose,
}) => {
  const [hasImagery, setHasImagery] = useState<boolean | null>(null);

  useEffect(() => setHasImagery(null), [point]);

  const nearbyMarkers = useMemo(() => {
    if (!point) return [];
    return markers
      .map((m) => ({
        marker: m,
        distM: GeoUtils.distanceMeters(point, m.markerCoordinate),
      }))
      .sort((a, b) => a.distM - b.distM)
      .slice(0, 4);
  }, [point, markers]);

  if (!point) return null;

  return (
    <div
      data-testid="street_view_modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-3 sm:p-5"
    >
      <div className="w-full max-w-3xl rounded-3xl bg-[var(--surface)] border border-[var(--outline)]/55 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[var(--outline)]/35">
          <div className="min-w-0">
            <h3 className="text-base font-extrabold text-[var(--ink)] truncate">Google Street View</h3>
            <p className="text-[11px] font-mono text-[var(--ink-muted)]">
              {point.lat.toFixed(4)}°N, {point.lon.toFixed(4)}°E
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            data-testid="street_view_close_button"
            className="w-9 h-9 rounded-xl bg-[var(--surface-elevated)] text-[var(--ink)] flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="relative h-72 sm:h-96 w-full bg-slate-900 overflow-hidden">
          <GoogleStreetViewHost point={point} onResolved={setHasImagery} />
          {hasImagery === false && (
            <p className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm font-semibold text-white">
              {L10n.text(locale, 'streetViewNoImagery')}
            </p>
          )}
        </div>

        {/* Footer: Nearby FVV Objects & Quick Actions */}
        <div className="p-4 space-y-3 overflow-y-auto">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                onCenterOnPoint(point);
                onClose();
              }}
              className="flex-1 min-w-[150px] h-10 rounded-xl bg-[var(--primary)] text-[var(--on-primary)] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <MapPin className="w-4 h-4" />
              <span>{L10n.text(locale, 'centerOnMap')}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onPinEmergencyHere(point);
                onClose();
              }}
              data-testid="street_view_pin_incident_button"
              className="flex-1 min-w-[150px] h-10 rounded-xl bg-[var(--error)] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <AlertTriangle className="w-4 h-4" />
              <span>{L10n.text(locale, 'pinHazardHere')}</span>
            </button>
          </div>

          {nearbyMarkers.length > 0 && (
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--ink-muted)] mb-1.5">
                {L10n.text(locale, 'nearbyFvvObjects')}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {nearbyMarkers.map(({ marker, distM }) => (
                  <button
                    key={marker.id}
                    type="button"
                    onClick={() => {
                      onSelectMarker(marker);
                      onClose();
                    }}
                    className="p-2 rounded-xl bg-[var(--surface-elevated)]/65 border border-[var(--outline)]/40 text-left flex items-center justify-between gap-2 hover:bg-[var(--surface-elevated)] cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="text-[10px] font-extrabold text-[var(--primary)]">{marker.code}</p>
                      <p className="text-xs font-bold text-[var(--ink)] truncate">{marker.name}</p>
                    </div>
                    <span className="text-[10px] font-mono font-bold text-[var(--ink-muted)] shrink-0">
                      {distM < 1000 ? `${Math.round(distM)} m` : `${(distM / 1000).toFixed(1)} km`}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
