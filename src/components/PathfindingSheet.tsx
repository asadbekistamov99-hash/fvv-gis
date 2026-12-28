import React, { useMemo } from 'react';
import { LocateFixed, Map as MapIcon, Route } from 'lucide-react';
import { AppLocale, GeoPoint, GisRegistryItem } from '../types/gis';
import { RoadDirections } from '../data/directionsApi';
import { routeStepText } from '../core/routeSteps';
import { GeoUtils } from '../core/geoUtils';
import { L10n } from '../core/localization';
import { ModalSheet } from './CommonComponents';

function formatDist(meters: number): string {
  return meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(2)} km`;
}

interface PathfindingSheetProps {
  locale: AppLocale;
  originLocation: GeoPoint | null;
  destinationMarker: GisRegistryItem | null;
  availableMarkers: GisRegistryItem[];
  directions: RoadDirections | null;
  /** Objects out of order next to the road. */
  hazards: GisRegistryItem[];
  loading: boolean;
  error: string | null;
  onSelectDestination: (marker: GisRegistryItem) => void;
  onRequestGpsFix: () => void;
  onClearRoute: () => void;
  onShowOnMap: () => void;
  onDismiss: () => void;
}

export const PathfindingSheet: React.FC<PathfindingSheetProps> = ({
  locale,
  originLocation,
  destinationMarker,
  availableMarkers,
  directions,
  hazards,
  loading,
  error,
  onSelectDestination,
  onRequestGpsFix,
  onClearRoute,
  onShowOnMap,
  onDismiss,
}) => {
  const sortedMarkers = useMemo(() => {
    const ref = originLocation ?? { lat: 41.2995, lon: 69.2401 };
    return [...availableMarkers].sort(
      (a, b) =>
        GeoUtils.distanceMeters(ref, a.markerCoordinate) -
        GeoUtils.distanceMeters(ref, b.markerCoordinate)
    );
  }, [availableMarkers, originLocation]);

  return (
    <ModalSheet open={true} onClose={onDismiss}>
      <div data-testid="pathfinding_sheet" className="space-y-4">
        {/* Header */}
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-[var(--primary-container)] text-[var(--on-primary-container)]">
            <Route className="w-6 h-6" />
          </div>
          <div>
            <h3 className="font-display text-lg font-extrabold text-[var(--ink)]">
              {L10n.text(locale, 'pathfindingTitle')}
            </h3>
            <p className="text-xs text-[var(--ink-muted)]">
              {L10n.text(locale, 'pathfindingSubtitle')}
            </p>
          </div>
        </div>

        {/* Origin & Destination Card */}
        <div className="rounded-2xl bg-[var(--surface-elevated)]/55 border border-[var(--outline)]/50 p-3.5 space-y-3">
          <div className="flex items-center gap-2.5">
            <LocateFixed className="w-4 h-4 text-[var(--primary)] shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-[11px] text-[var(--ink-muted)]">
                {L10n.text(locale, 'routeOriginGps')}
              </p>
              <p className="text-xs font-mono font-semibold text-[var(--ink)]">
                {originLocation
                  ? `${originLocation.lat.toFixed(5)}° N, ${originLocation.lon.toFixed(5)}° E`
                  : L10n.text(locale, 'emergencyGpsUnavailable')}
              </p>
            </div>
            <button
              type="button"
              onClick={onRequestGpsFix}
              data-testid="pathfinding_capture_gps_button"
              className="px-2.5 py-1.5 rounded-lg text-xs font-bold text-[var(--primary)] hover:bg-[var(--surface-elevated)] cursor-pointer"
            >
              {L10n.text(locale, 'emergencyCaptureGps')}
            </button>
          </div>

          <div className="h-px bg-[var(--outline)]/40" />

          <div>
            <label className="block text-[11px] font-semibold text-[var(--ink-muted)] mb-1">
              {L10n.text(locale, 'routeDestination')}
            </label>
            <select
              value={destinationMarker?.id ?? ''}
              onChange={(e) => {
                const found = sortedMarkers.find((m) => m.id === e.target.value);
                if (found) onSelectDestination(found);
              }}
              data-testid="pathfinding_destination_dropdown"
              className="w-full rounded-xl border border-[var(--outline)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--ink)] focus:outline-none focus:border-[var(--primary)]"
            >
              <option value="" disabled>
                {L10n.text(locale, 'selectDestinationMarker')}
              </option>
              {sortedMarkers.slice(0, 25).map((candidate) => {
                const distLabel = originLocation
                  ? ` (${formatDist(GeoUtils.distanceMeters(originLocation, candidate.markerCoordinate))})`
                  : '';
                return (
                  <option key={candidate.id} value={candidate.id}>
                    {candidate.code} · {candidate.name}
                    {distLabel}
                  </option>
                );
              })}
            </select>
          </div>
        </div>

        {loading && (
          <p className="text-sm text-[var(--ink-muted)]">{L10n.text(locale, 'routeLoading')}</p>
        )}
        {error && (
          <p
            data-testid="pathfinding_error"
            className="rounded-xl bg-[var(--error-container)] text-[var(--on-error-container)] p-3 text-sm font-semibold"
          >
            {error}
          </p>
        )}

        {directions && (
          <>
            <div
              className={`rounded-2xl p-3.5 border space-y-2 ${
                hazards.length > 0
                  ? 'bg-[var(--tertiary-container)] border-[var(--tertiary)]'
                  : 'bg-[var(--secondary-container)] border-[var(--secondary)]'
              }`}
            >
              <p
                data-testid="pathfinding_summary_metrics"
                className="font-display text-xl font-extrabold text-[var(--ink)] tabular-nums"
              >
                {formatDist(directions.distanceM)} · {Math.max(1, Math.round(directions.durationS / 60))}{' '}
                {L10n.text(locale, 'etaMinutes')}
              </p>
              <p className="text-xs text-[var(--ink-muted)]">
                {L10n.text(locale, 'directionsDisclaimer')}
                {directions.sourceDate !== 'unknown' && ` · OpenStreetMap, ${directions.sourceDate}`}
              </p>
              {hazards.length > 0 && (
                <div data-testid="pathfinding_hazards" className="pt-2 border-t border-[var(--outline)]/50">
                  <p className="text-xs font-bold text-[var(--ink)]">
                    {L10n.text(locale, 'hazardsAlongRoute')}
                  </p>
                  {hazards.map((h) => (
                    <p key={h.id} className="text-xs text-[var(--ink)]">
                      {h.code} · {h.name} — {L10n.text(locale, h.operationalStatus)}
                    </p>
                  ))}
                </div>
              )}
            </div>

            <div>
              <p className="text-sm font-bold text-[var(--ink)] mb-2">
                {L10n.text(locale, 'turnByTurnSteps')}
              </p>
              <ol className="space-y-2">
                {directions.steps.map((step, idx) => (
                  <li
                    key={idx}
                    className="rounded-xl bg-[var(--surface-elevated)]/40 border border-[var(--outline)]/35 p-3 flex items-center gap-3"
                  >
                    <span className="w-7 h-7 rounded-lg flex items-center justify-center text-xs font-extrabold shrink-0 bg-[var(--primary-container)] text-[var(--on-primary-container)]">
                      {idx + 1}
                    </span>
                    <span className="min-w-0 flex-1 text-xs font-bold text-[var(--ink)]">
                      {routeStepText(locale, step)}
                    </span>
                    <span className="text-xs font-bold text-[var(--primary)] tabular-nums shrink-0">
                      {formatDist(step.distance_m)}
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          </>
        )}

        <div className="flex gap-2.5 pt-1">
          <button
            type="button"
            onClick={onClearRoute}
            data-testid="pathfinding_clear_button"
            className="flex-1 h-12 rounded-xl border border-[var(--outline)] text-sm font-semibold text-[var(--ink)] hover:bg-[var(--surface-elevated)] cursor-pointer"
          >
            {L10n.text(locale, 'clearRoute')}
          </button>
          <button
            type="button"
            disabled={!directions}
            onClick={onShowOnMap}
            data-testid="pathfinding_show_on_map_button"
            className="flex-[1.3] h-12 rounded-xl bg-[var(--primary)] text-[var(--on-primary)] text-sm font-bold flex items-center justify-center gap-2 hover:opacity-95 cursor-pointer disabled:opacity-45"
          >
            <MapIcon className="w-4 h-4" />
            <span>{L10n.text(locale, 'showOnMap')}</span>
          </button>
        </div>
      </div>
    </ModalSheet>
  );
};
