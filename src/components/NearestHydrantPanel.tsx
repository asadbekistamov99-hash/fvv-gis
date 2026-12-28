import React, { useEffect, useMemo, useState } from 'react';
import { Flame, LocateFixed, Phone, X } from 'lucide-react';
import { L10n } from '../core/localization';
import { HydrantOption, findHydrants, rankByRoad } from '../core/nearestHydrant';
import { ACCESS_BLOCKED, parsePassport } from '../core/passportFields';
import { loadRoadDistances } from '../data/directionsApi';
import { AppLocale, GeoPoint, GisRegistryItem, InfrastructureObjectEntity } from '../types/gis';
import { SyntheticBadge, triggerPhoneCall } from './CommonComponents';

const SHOWN = 5;

interface NearestHydrantPanelProps {
  locale: AppLocale;
  /** Null until the place of the fire is chosen. */
  fire: GeoPoint | null;
  markers: GisRegistryItem[];
  /** Registry records with passports; empty for citizens. */
  objects: InfrastructureObjectEntity[];
  offline: boolean;
  routeError: string | null;
  onUseGps: () => void;
  onChangeFire: () => void;
  onChoose: (fire: GeoPoint, hydrant: GisRegistryItem) => void;
  onClose: () => void;
}

const formatDistance = (meters: number) =>
  meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(2)} km`;

function waterSupply(passport: Record<string, unknown>): string {
  const { flow_lps, measured_pressure_kpa, connection_diameter_mm } = passport;
  return [
    flow_lps && `${flow_lps} L/s`,
    measured_pressure_kpa && `${measured_pressure_kpa} kPa`,
    connection_diameter_mm && `Ø${connection_diameter_mm} mm`,
  ]
    .filter(Boolean)
    .join(' · ');
}

export const NearestHydrantPanel: React.FC<NearestHydrantPanelProps> = ({
  locale,
  fire,
  markers,
  objects,
  offline,
  routeError,
  onUseGps,
  onChangeFire,
  onChoose,
  onClose,
}) => {
  // Kept from the moment the fire is marked, so a background refresh cannot reorder the list.
  const [search, setSearch] = useState<{ fire: GeoPoint; skipped: GisRegistryItem[] } | null>(null);
  const [options, setOptions] = useState<HydrantOption[]>([]);
  const [ranking, setRanking] = useState<'loading' | 'road' | 'straight'>('loading');
  const [chosenId, setChosenId] = useState<string | null>(null);

  if (fire !== (search?.fire ?? null)) {
    const found = fire && findHydrants(fire, markers);
    setSearch(fire && found && { fire, skipped: found.skipped });
    setOptions(found?.options ?? []);
    setRanking(offline ? 'straight' : 'loading');
    setChosenId(null);
  }

  useEffect(() => {
    if (!fire || ranking !== 'loading' || options.length === 0) return;
    let current = true;
    loadRoadDistances(fire, options.map((o) => o.marker.markerCoordinate))
      .then((roads) => {
        if (!current) return;
        setOptions(rankByRoad(options, roads));
        setRanking(roads.some(Boolean) ? 'road' : 'straight');
      })
      .catch(() => current && setRanking('straight'));
    return () => {
      current = false;
    };
  }, [fire, options, ranking]);

  const chosen = options.find((o) => o.marker.id === chosenId) ?? options[0];
  const chosenMarker = ranking === 'loading' && !chosenId ? null : chosen?.marker;
  useEffect(() => {
    if (fire && chosenMarker) onChoose(fire, chosenMarker);
  }, [fire, chosenMarker, onChoose]);

  const records = useMemo(() => new Map(objects.map((o) => [o.id, o])), [objects]);

  return (
    <div
      data-testid="nearest_hydrant_panel"
      className="absolute bottom-0 inset-x-0 sm:bottom-3.5 sm:left-3.5 sm:right-auto sm:w-[400px] z-20 max-h-[48%] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-[var(--surface)] border border-[var(--error)] p-3.5 shadow-2xl space-y-3"
    >
      <div className="flex items-center gap-2">
        <Flame className="w-5 h-5 text-[var(--error)] shrink-0" />
        <h3 className="font-display text-base font-extrabold text-[var(--ink)] flex-1">
          {L10n.text(locale, 'nearestHydrant')}
        </h3>
        <button
          type="button"
          onClick={() => triggerPhoneCall('101')}
          className="h-10 px-3 rounded-xl border border-[var(--error)] text-[var(--error)] text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Phone className="w-3.5 h-3.5" />
          101
        </button>
        <button
          type="button"
          onClick={onClose}
          aria-label={L10n.pick(locale, 'Yopish', 'Закрыть', 'Close')}
          data-testid="nearest_hydrant_close"
          className="w-10 h-10 rounded-xl flex items-center justify-center text-[var(--ink)] hover:bg-[var(--surface-elevated)] cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {!fire ? (
        <>
          <p className="text-sm font-semibold text-[var(--ink)]">{L10n.text(locale, 'hydrantTapFire')}</p>
          <button
            type="button"
            onClick={onUseGps}
            data-testid="nearest_hydrant_gps"
            className="w-full h-12 rounded-xl bg-red-600 text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <LocateFixed className="w-4 h-4" />
            {L10n.text(locale, 'hydrantFireAtMyGps')}
          </button>
        </>
      ) : (
        <>
          {options.length === 0 ? (
            <p data-testid="nearest_hydrant_none" className="text-sm font-semibold text-[var(--ink)]">
              {L10n.text(locale, 'hydrantNone')}
            </p>
          ) : (
            ranking !== 'road' && (
              <p data-testid="nearest_hydrant_note" className="text-xs font-semibold text-[var(--ink-muted)]">
                {L10n.text(locale, ranking === 'loading' ? 'hydrantRanking' : 'hydrantStraightOnly')}
              </p>
            )
          )}
          <ol className="space-y-2">
            {options.slice(0, SHOWN).map(({ marker, straightM, road }, i) => {
              const record = records.get(marker.id);
              const passport = parsePassport(record?.passportJson ?? '{}');
              const water = waterSupply(passport);
              return (
                <li key={marker.id}>
                  <button
                    type="button"
                    onClick={() => setChosenId(marker.id)}
                    data-testid={`nearest_hydrant_${i}`}
                    aria-pressed={marker === chosenMarker}
                    className={`w-full text-left rounded-xl border p-3 cursor-pointer ${
                      marker === chosenMarker
                        ? 'border-[var(--primary)] bg-[var(--primary-container)]'
                        : 'border-[var(--outline)]/50 hover:bg-[var(--surface-elevated)]'
                    }`}
                  >
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="text-sm font-bold text-[var(--ink)] min-w-0 truncate">
                        {[marker.code, marker.name].filter(Boolean).join(' · ')}
                      </span>
                      <span className="text-base font-extrabold text-[var(--ink)] tabular-nums shrink-0">
                        {formatDistance(road?.distanceM ?? straightM)}
                      </span>
                    </span>
                    <span className="block text-xs text-[var(--ink-muted)]">
                      {road
                        ? `${L10n.text(locale, 'hydrantByRoad')}, ${Math.max(1, Math.round(road.durationS / 60))} ${L10n.text(locale, 'etaMinutes')} · ${formatDistance(straightM)} ${L10n.text(locale, 'hydrantStraight')}`
                        : L10n.text(locale, 'hydrantStraight')}
                    </span>
                    {record?.address && (
                      <span className="block text-xs text-[var(--ink)]">{record.address}</span>
                    )}
                    {passport.accessibility_status === ACCESS_BLOCKED && (
                      <span className="block text-xs font-bold text-[var(--error)]">
                        {L10n.text(locale, 'hydrantAccessBlocked')}
                      </span>
                    )}
                    {water && <span className="block text-xs font-bold text-[var(--ink)]">{water}</span>}
                    {marker.lifecycle !== 'published' && (
                      <span className="block text-xs font-bold text-[var(--error)]">
                        {L10n.text(locale, 'hydrantUnverified')}
                      </span>
                    )}
                    {marker.isSynthetic && <SyntheticBadge locale={locale} />}
                  </button>
                </li>
              );
            })}
          </ol>
          {search && search.skipped.length > 0 && (
            <p data-testid="nearest_hydrant_skipped" className="text-xs text-[var(--ink-muted)]">
              {L10n.text(locale, 'hydrantSkipped')}:{' '}
              {search.skipped.map((m) => m.code || m.name).join(', ')}
            </p>
          )}
          {routeError && ranking === 'road' && (
            <p className="text-xs font-semibold text-[var(--error)]">{routeError}</p>
          )}
          <button
            type="button"
            onClick={onChangeFire}
            data-testid="nearest_hydrant_change"
            className="w-full h-11 rounded-xl border border-[var(--outline)] text-sm font-semibold text-[var(--ink)] hover:bg-[var(--surface-elevated)] cursor-pointer"
          >
            {L10n.text(locale, 'hydrantChangeFire')}
          </button>
        </>
      )}
    </div>
  );
};
