import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ClipboardCheck,
  Copy,
  Crosshair,
  ExternalLink,
  FileText,
  Flame,
  MapPinned,
  Navigation,
} from 'lucide-react';
import {
  AppLocale,
  GisRegistryItem,
  InfrastructureObjectEntity,
  isIncident,
} from '../types/gis';
import { L10n } from '../core/localization';
import {
  parsePassport,
  passportFieldDisplay,
  passportFieldsFor,
} from '../core/passportFields';
import { useObjectRecords } from '../context/useObjectRecords';
import {
  CategoryIcon,
  DataRowView,
  ModalSheet,
  StatusPill,
  SyntheticBadge,
} from './CommonComponents';

interface RegistryMarkerDetailSheetProps {
  marker: GisRegistryItem | null;
  object?: InfrastructureObjectEntity | null;
  locale: AppLocale;
  isEmployee: boolean;
  canEdit: boolean;
  onDismiss: () => void;
  onCenterOnMarker: (marker: GisRegistryItem) => void;
  onFindRoute: (marker: GisRegistryItem) => void;
  onFindHydrant: (marker: GisRegistryItem) => void;
  onOpenPassport: (objectId: string) => void;
  onEdit: (objectId: string) => void;
  onNotify?: (message: string) => void;
}

function formatReadableTimestamp(raw: string): string {
  const ms = Date.parse(raw);
  if (Number.isNaN(ms)) return raw;
  const iso = new Date(ms).toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;
}

export const RegistryMarkerDetailSheet: React.FC<RegistryMarkerDetailSheetProps> = ({
  marker,
  object = null,
  locale,
  isEmployee,
  canEdit,
  onDismiss,
  onCenterOnMarker,
  onFindRoute,
  onFindHydrant,
  onOpenPassport,
  onEdit,
  onNotify,
}) => {
  const [copiedCoords, setCopiedCoords] = useState(false);

  // Only load inspections/files for verified employees on real registry objects.
  const recordObjectId =
    marker && isEmployee && !isIncident(marker.id) ? marker.id : '';
  const { inspections, files, queuedFiles } = useObjectRecords(recordObjectId);

  const passport = useMemo(
    () => parsePassport(object?.passportJson ?? '{}'),
    [object?.passportJson]
  );

  if (!marker) return null;

  const isInc = isIncident(marker.id);
  const displayCode = object?.code || marker.code;
  const displayDescription = (object?.description || marker.description).trim();
  const displayAddress = (object?.address ?? '').trim();
  const displayAccuracy = object?.accuracyM ?? marker.accuracyM;
  const displayUpdated = object?.updatedAt || marker.updatedAt;
  const latStr = marker.markerCoordinate.lat.toFixed(5);
  const lonStr = marker.markerCoordinate.lon.toFixed(5);
  const coordsText = `${latStr}, ${lonStr}`;
  const coordsDisplay = `${latStr}° N, ${lonStr}° E`;
  const externalMapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(coordsText)}`;

  const geometryLabel =
    marker.geometryType === 'POINT'
      ? L10n.text(locale, 'point')
      : marker.geometryType === 'LINE'
      ? L10n.text(locale, 'line')
      : L10n.text(locale, 'polygon');

  const passportFields = passportFieldsFor(marker.categoryId);
  const visiblePassportRows = passportFields
    .map((field) => {
      const value = passportFieldDisplay(locale, field, passport[field.key]);
      if (value === '') return null;
      return {
        key: field.key,
        label: L10n.pick(locale, field.labelUz, field.labelRu, field.labelEn),
        value,
        mono: field.kind !== 'text' && field.kind !== 'select',
      };
    })
    .filter((row): row is NonNullable<typeof row> => row !== null);

  const otherPassportRows = Object.entries(passport)
    .filter(
      ([key, value]) =>
        !['schema_version', 'pressure_unit'].includes(key) &&
        !passportFields.some((field) => field.key === key) &&
        value !== null &&
        value !== '' &&
        typeof value !== 'object'
    )
    .map(([key, value]) => ({
      key,
      label: key.replace(/_/g, ' '),
      value: String(value),
      mono: typeof value === 'number',
    }));

  const hasPassportData =
    visiblePassportRows.length > 0 || otherPassportRows.length > 0;
  const lacksMeasurementDate =
    !isInc &&
    marker.categoryId === 'fire_hydrant' &&
    !passport.measurement_date;

  const recentInspections = inspections.slice(0, 3);
  const totalAttachments = queuedFiles.length + (files?.length ?? 0);

  const handleCopyCoords = async () => {
    try {
      await navigator.clipboard.writeText(coordsText);
      setCopiedCoords(true);
      onNotify?.(
        L10n.pick(
          locale,
          `Koordinatalar nusxalandi: ${coordsText}`,
          `Координаты скопированы: ${coordsText}`,
          `Coordinates copied: ${coordsText}`
        )
      );
      window.setTimeout(() => setCopiedCoords(false), 1800);
    } catch {
      onNotify?.(coordsText);
    }
  };

  return (
    <ModalSheet
      open={true}
      onClose={onDismiss}
      title={marker.name}
      subtitle={displayCode ? `${displayCode} · ${marker.categoryName}` : marker.categoryName}
      maxWidthClass="max-w-xl"
    >
      <div data-testid="registry_marker_detail_sheet" className="space-y-4">
        {/* Identity header & status badges */}
        <div className="flex items-start gap-3">
          <div className="w-12 h-12 rounded-2xl bg-[var(--primary-container)] text-[var(--on-primary-container)] flex items-center justify-center shrink-0">
            <CategoryIcon categoryId={marker.categoryId} className="w-6 h-6" />
          </div>
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <StatusPill value={marker.operationalStatus} locale={locale} />
              {isEmployee && <StatusPill value={marker.lifecycle} locale={locale} />}
              {isEmployee && object && (
                <span className="text-xs font-mono font-semibold text-[var(--ink-muted)]">
                  v{object.version}
                </span>
              )}
              {marker.isSynthetic && <SyntheticBadge locale={locale} />}
            </div>
            {displayDescription.length > 0 && (
              <p className="text-sm text-[var(--ink)] leading-relaxed">
                {displayDescription}
              </p>
            )}
          </div>
        </div>

        {/* Core info & location */}
        <section className="rounded-2xl bg-[var(--surface-elevated)]/60 border border-[var(--outline)]/40 px-4 py-2.5">
          <h4 className="text-[11px] font-bold uppercase tracking-wider text-[var(--ink-muted)] pb-1">
            {L10n.pick(
              locale,
              'Asosiy ma’lumotlar va joylashuv',
              'Основная информация и расположение',
              'General info & location'
            )}
          </h4>
          <div className="divide-y divide-[var(--outline)]/35">
            {displayCode && (
              <DataRowView
                label={L10n.pick(locale, 'Kod', 'Код', 'Code')}
                value={displayCode}
                mono
              />
            )}
            <DataRowView label={L10n.text(locale, 'itemType')} value={marker.categoryName} />
            <DataRowView label={L10n.text(locale, 'region')} value={marker.regionName} />
            {displayAddress.length > 0 && (
              <DataRowView label={L10n.text(locale, 'address')} value={displayAddress} />
            )}
            <DataRowView label={L10n.text(locale, 'geometry')} value={geometryLabel} />
            <DataRowView
              label={L10n.text(locale, 'coordinates')}
              value={coordsDisplay}
              mono
            />
            {displayAccuracy !== null && (
              <DataRowView
                label={L10n.text(locale, 'accuracy')}
                value={`±${displayAccuracy.toFixed(1)} m`}
                mono
              />
            )}
            <DataRowView
              label={L10n.text(locale, 'updated')}
              value={formatReadableTimestamp(displayUpdated)}
              mono
            />
          </div>

          <div className="flex flex-wrap gap-2 pt-3 pb-1 border-t border-[var(--outline)]/35 mt-1">
            <button
              type="button"
              onClick={() => void handleCopyCoords()}
              data-testid="marker_sheet_copy_coords_button"
              className="flex-1 min-w-[140px] min-h-[44px] px-3 rounded-xl border border-[var(--outline)]/70 bg-[var(--surface)] text-[var(--ink)] text-xs font-bold inline-flex items-center justify-center gap-1.5 hover:bg-[var(--surface-elevated)] cursor-pointer whitespace-nowrap"
            >
              {copiedCoords ? (
                <Check className="w-4 h-4 text-emerald-500 shrink-0" />
              ) : (
                <Copy className="w-4 h-4 shrink-0" />
              )}
              <span>
                {copiedCoords
                  ? L10n.pick(locale, 'Nusxalandi', 'Скопировано', 'Copied')
                  : L10n.pick(
                      locale,
                      'Koordinatani nusxalash',
                      'Копировать координаты',
                      'Copy coordinates'
                    )}
              </span>
            </button>
            <a
              href={externalMapUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex-1 min-w-[140px] min-h-[44px] px-3 rounded-xl border border-[var(--outline)]/70 bg-[var(--surface)] text-[var(--ink)] text-xs font-bold inline-flex items-center justify-center gap-1.5 hover:bg-[var(--surface-elevated)] whitespace-nowrap"
            >
              <ExternalLink className="w-4 h-4 shrink-0" />
              <span>
                {L10n.pick(
                  locale,
                  'Google Maps’da ochish',
                  'Открыть в Google Maps',
                  'Open in Google Maps'
                )}
              </span>
            </a>
          </div>
        </section>

        {/* Technical passport section */}
        {!isInc && (
          <section className="rounded-2xl bg-[var(--surface-elevated)]/60 border border-[var(--outline)]/40 px-4 py-2.5">
            <h4 className="text-[11px] font-bold uppercase tracking-wider text-[var(--ink-muted)] pb-1">
              {L10n.text(locale, 'technicalPassport')}
            </h4>

            {lacksMeasurementDate && (
              <div className="my-2 rounded-xl bg-[var(--tertiary-container)]/75 text-[var(--on-tertiary-container)] px-3 py-2.5 text-xs font-semibold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  {L10n.pick(
                    locale,
                    'O‘lchov sanasi ko‘rsatilmagan — dalada bosim va sarf o‘lchovini yangilang.',
                    'Дата измерения отсутствует — обновите замеры давления и расхода.',
                    'Measurement date missing — update pressure and flow readings.'
                  )}
                </span>
              </div>
            )}

            {hasPassportData ? (
              <div className="divide-y divide-[var(--outline)]/35">
                {visiblePassportRows.map((row) => (
                  <DataRowView
                    key={row.key}
                    label={row.label}
                    value={row.value}
                    mono={row.mono}
                  />
                ))}
                {otherPassportRows.map((row) => (
                  <DataRowView
                    key={row.key}
                    label={row.label}
                    value={row.value}
                    mono={row.mono}
                  />
                ))}
              </div>
            ) : (
              <p className="text-xs text-[var(--ink-muted)] py-2">
                {L10n.pick(
                  locale,
                  'Texnik pasport bo‘yicha qo‘shimcha maydonlar hali kiritilmagan.',
                  'Дополнительные поля технического паспорта пока не заполнены.',
                  'Additional technical passport fields have not been entered yet.'
                )}
              </p>
            )}
          </section>
        )}

        {/* Recent inspections & attachments summary (employees only) */}
        {isEmployee && !isInc && (
          <section className="rounded-2xl bg-[var(--surface-elevated)]/60 border border-[var(--outline)]/40 px-4 py-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-[11px] font-bold uppercase tracking-wider text-[var(--ink-muted)] inline-flex items-center gap-1.5">
                <ClipboardCheck className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {L10n.text(locale, 'inspections')} ({inspections.length})
                </span>
              </h4>
              {totalAttachments > 0 && (
                <span className="text-xs font-mono text-[var(--ink-muted)]">
                  {L10n.text(locale, 'attachments')}: {totalAttachments}
                </span>
              )}
            </div>

            {recentInspections.length > 0 ? (
              <div className="divide-y divide-[var(--outline)]/35">
                {recentInspections.map((insp) => (
                  <div key={insp.id} className="py-2 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[var(--ink)] truncate">
                        {insp.inspectorName}
                      </span>
                      <span className="text-[11px] font-mono text-[var(--ink-muted)] shrink-0">
                        {formatReadableTimestamp(insp.inspectedAt)}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusPill value={insp.operationalStatus} locale={locale} />
                      {insp.condition && (
                        <span className="text-xs text-[var(--ink-muted)]">
                          {insp.condition}
                        </span>
                      )}
                    </div>
                    {insp.notes && (
                      <p className="text-xs text-[var(--ink-muted)] leading-snug">
                        {insp.notes}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-[var(--ink-muted)] pb-1">
                {L10n.pick(
                  locale,
                  'Hali tekshiruv yozuvlari kiritilmagan.',
                  'Записи проверок пока отсутствуют.',
                  'No inspection records yet.'
                )}
              </p>
            )}
          </section>
        )}

        {/* Primary actions */}
        <div className="space-y-2.5 pt-1">
          {(isInc || marker.categoryId !== 'fire_hydrant') && (
            <button
              type="button"
              onClick={() => onFindHydrant(marker)}
              data-testid="marker_sheet_hydrant_button"
              className={`w-full min-h-[44px] px-4 rounded-xl font-bold text-sm flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap ${
                isInc
                  ? 'bg-red-600 text-white hover:opacity-95'
                  : 'border border-amber-500/60 bg-amber-500/10 text-amber-300 hover:bg-amber-500/15'
              }`}
            >
              <Flame className="w-4 h-4 shrink-0" />
              <span>{L10n.text(locale, 'nearestHydrant')}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => onFindRoute(marker)}
            data-testid="marker_sheet_route_button"
            className="w-full min-h-[44px] px-4 rounded-xl bg-[var(--primary)] text-[var(--on-primary)] font-bold text-sm flex items-center justify-center gap-2 hover:opacity-95 cursor-pointer whitespace-nowrap"
          >
            <Navigation className="w-4 h-4 shrink-0" />
            <span>{L10n.text(locale, 'shortestRoute')}</span>
          </button>

          {canEdit && !isInc && (
            <button
              type="button"
              onClick={() => onEdit(marker.id)}
              data-testid="marker_sheet_edit_button"
              className="w-full min-h-[44px] px-4 rounded-xl border border-[var(--primary)] text-[var(--primary)] font-bold text-sm flex items-center justify-center gap-2 hover:bg-[var(--surface-elevated)] cursor-pointer whitespace-nowrap"
            >
              <MapPinned className="w-4 h-4 shrink-0" />
              <span>{L10n.text(locale, 'fixLocationAndData')}</span>
            </button>
          )}

          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={() => onCenterOnMarker(marker)}
              data-testid="marker_sheet_center_button"
              className="flex-1 min-w-[140px] min-h-[44px] px-3 rounded-xl border border-[var(--outline)] text-[var(--ink)] font-semibold text-sm flex items-center justify-center gap-2 hover:bg-[var(--surface-elevated)] cursor-pointer whitespace-nowrap"
            >
              <Crosshair className="w-4 h-4 shrink-0" />
              <span>{L10n.text(locale, 'centerOnMap')}</span>
            </button>

            {isEmployee && (
              <button
                type="button"
                onClick={() => onOpenPassport(marker.id)}
                data-testid="map_open_passport_button"
                className="flex-1 min-w-[140px] min-h-[44px] px-3 rounded-xl bg-[var(--primary-container)] text-[var(--on-primary-container)] font-bold text-sm flex items-center justify-center gap-2 hover:opacity-90 cursor-pointer whitespace-nowrap"
              >
                <FileText className="w-4 h-4 shrink-0" />
                <span>{L10n.text(locale, 'technicalPassport')}</span>
              </button>
            )}
          </div>

          {!isEmployee && !isInc && (
            <p className="text-[11px] text-[var(--ink-muted)] text-center pt-0.5">
              {L10n.pick(
                locale,
                'Ichki hujjatlar, tekshiruv tarixi va tahrirlash faqat xodimlar uchun ochiq.',
                'Внутренние документы, история проверок и редактирование доступны только сотрудникам.',
                'Internal documents, inspection history, and editing are available to staff only.'
              )}
            </p>
          )}
        </div>
      </div>
    </ModalSheet>
  );
};
