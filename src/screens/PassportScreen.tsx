import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Globe,
  ArrowLeft,
  Edit3,
  Navigation,
  Paperclip,
  Send,
} from 'lucide-react';
import { GeoUtils, localizedCategoryName, localizedRegionName, representativePoint } from '../core/geoUtils';
import { parsePassport, passportFieldDisplay, passportFieldsFor } from '../core/passportFields';
import { requestBrowserGpsFix } from '../core/locationHelper';
import { L10n } from '../core/localization';
import { useApp } from '../context/AppContext';
import { useObjectRecords } from '../context/useObjectRecords';
import {
  AppRoute,
  canAccountEditObjects,
  canAccountReviewOrPublish,
  isIncident,
} from '../types/gis';
import { FileList } from '../components/FileList';
import { ReviewActions } from '../components/ReviewActions';
import {
  ConfirmDialog,
  DataRowView,
  EmptyPanel,
  ModalSheet,
  SectionCard,
  StatusPill,
  SyntheticBadge,
} from '../components/CommonComponents';

export const PassportScreen: React.FC<{
  objectId: string;
  onNavigate: (route: AppRoute) => void;
  onBack: () => void;
}> = ({ objectId, onNavigate, onBack }) => {
  const {
    state,
    regions,
    categories,
    getObjectById,
    registrySession,
    submitObjectForReview,
    publishForCitizens,
    archiveObject,
    requestRoute,
    syncQueue,
    showMessage,
  } = useApp();
  const locale = state.locale;

  const [archiveConfirmOpen, setArchiveConfirmOpen] = useState(false);
  const [submitConfirmOpen, setSubmitConfirmOpen] = useState(false);
  const [previewUri, setPreviewUri] = useState<string | null>(null);

  const obj = getObjectById(objectId);
  const { inspections, queuedFiles, files } = useObjectRecords(obj?.id ?? '');

  const passport = useMemo(() => parsePassport(obj?.passportJson ?? '{}'), [obj]);

  if (!obj) {
    return (
      <div className="max-w-3xl mx-auto p-6">
        <EmptyPanel locale={locale} />
      </div>
    );
  }

  const category = categories.find((c) => c.id === obj.categoryId);
  const region = regions.find((r) => r.id === obj.regionId);
  const parsedGeom = GeoUtils.parseGeoJson(obj.geometryJson);
  const coord = parsedGeom ? representativePoint(parsedGeom) : null;
  const isReviewer = canAccountReviewOrPublish(state.account);
  const isRegistryObject = !isIncident(obj.id);
  const canEdit = isRegistryObject && canAccountEditObjects(state.account);
  const lacksMeasurement = obj.categoryId === 'fire_hydrant' && !passport.measurement_date;
  const fields = passportFieldsFor(obj.categoryId);
  const otherValues = Object.entries(passport).filter(
    ([key, value]) =>
      !['schema_version', 'pressure_unit'].includes(key) &&
      !fields.some((field) => field.key === key) &&
      value !== null &&
      typeof value !== 'object'
  );
  // Workflow actions need the registry copy, so they wait until the queued edit is synchronized.
  // Files wait too: readers do not see those added after publication.
  const isQueued = syncQueue.some(
    (op) =>
      op.objectId === obj.id &&
      (op.entityType === 'infrastructure' || op.entityType === 'object_file') &&
      (op.status === 'pending' || op.action === 'create')
  );
  const canSubmit =
    canEdit &&
    !isQueued &&
    (obj.lifecycle === 'draft' ||
      obj.lifecycle === 'requires_correction' ||
      obj.lifecycle === 'rejected');

  const handleRequestRouteClick = async () => {
    const fix = await requestBrowserGpsFix();
    if (!fix) {
      showMessage(L10n.text(locale, 'gpsUnavailableMsg'));
      return;
    }
    if (await requestRoute(obj.id, fix.point)) onNavigate({ name: 'routes' });
  };

  return (
    <div className="max-w-3xl mx-auto p-4 sm:p-6 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[var(--outline)] text-xs font-bold text-[var(--ink)] hover:bg-[var(--surface-elevated)] cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{L10n.pick(locale, 'Orqaga', 'Назад', 'Back')}</span>
        </button>

        {canEdit && (
          <button
            type="button"
            onClick={() => onNavigate({ name: 'objectForm', objectId: obj.id })}
            data-testid="passport_edit_button"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[var(--primary-container)] text-[var(--on-primary-container)] text-xs font-bold cursor-pointer"
          >
            <Edit3 className="w-3.5 h-3.5" />
            <span>{L10n.text(locale, 'edit')}</span>
          </button>
        )}
      </div>

      {/* Header card */}
      <SectionCard>
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-black text-[var(--primary)]">{obj.code}</span>
            <span className="text-xs font-mono text-[var(--ink-muted)]">v{obj.version}</span>
          </div>
          <h2 className="font-display text-xl font-extrabold text-[var(--ink)]">{obj.name}</h2>
          {obj.description && <p className="text-sm text-[var(--ink-muted)]">{obj.description}</p>}
          <div className="flex flex-wrap gap-2 pt-1">
            <StatusPill value={obj.operationalStatus} locale={locale} />
            <StatusPill value={obj.lifecycle} locale={locale} />
            {isQueued && <StatusPill value="queued_offline" locale={locale} />}
            {obj.isSynthetic && <SyntheticBadge locale={locale} />}
          </div>
        </div>
      </SectionCard>

      {/* Measurements & Offline Warning */}
      <SectionCard title={L10n.text(locale, 'technicalPassport')}>
        {lacksMeasurement && (
          <div className="mb-3 rounded-xl bg-[var(--tertiary-container)]/75 text-[var(--on-tertiary-container)] px-3 py-2.5 text-xs font-semibold flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              {L10n.pick(
                locale,
                'O‘lchov sanasi ko‘rsatilmagan — dalada tekshiruv o‘lchovini yangilang.',
                'Дата измерения отсутствует — обновите полевые замеры.',
                'Measurement date missing — record field measurements during inspection.'
              )}
            </span>
          </div>
        )}

        <div className="divide-y divide-[var(--outline)]/35">
          <DataRowView
            label={L10n.text(locale, 'category')}
            value={category ? localizedCategoryName(category, locale) : obj.categoryId}
          />
          <DataRowView
            label={L10n.text(locale, 'region')}
            value={region ? localizedRegionName(region, locale) : obj.regionId}
          />
          {coord && (
            <DataRowView
              label={L10n.text(locale, 'coordinates')}
              value={`${coord.lat.toFixed(5)}° N, ${coord.lon.toFixed(5)}° E`}
              mono
            />
          )}
          {obj.accuracyM !== null && (
            <DataRowView label={L10n.text(locale, 'accuracy')} value={`±${obj.accuracyM} m`} mono />
          )}
          {obj.address && <DataRowView label={L10n.text(locale, 'address')} value={obj.address} />}
          {fields.map((field) => {
            const text = passportFieldDisplay(locale, field, passport[field.key]);
            if (text === '') return null;
            const label = L10n.pick(locale, field.labelUz, field.labelRu, field.labelEn);
            return <DataRowView key={field.key} label={label} value={text} mono={field.kind !== 'text' && field.kind !== 'select'} />;
          })}
          {otherValues.map(([key, value]) => (
            <DataRowView key={key} label={key.replace(/_/g, ' ')} value={String(value)} />
          ))}
          <DataRowView label={L10n.text(locale, 'updated')} value={obj.updatedAt} mono />
        </div>
      </SectionCard>

      {/* Attachments */}
      <SectionCard title={`${L10n.text(locale, 'attachments')} (${queuedFiles.length + (files?.length ?? 0)})`}>
        {queuedFiles.length > 0 && (
          <div className="mb-2 space-y-2">
            {queuedFiles.map((file) => (
              <div
                key={file.id}
                className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-[var(--surface-elevated)]/55 border border-[var(--outline)]/40"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Paperclip className="w-4 h-4 text-[var(--primary)] shrink-0" />
                  <span className="text-xs font-semibold text-[var(--ink)] truncate">
                    {file.filename} · {L10n.text(locale, 'fileWaiting')}
                  </span>
                </div>
                {file.uriString.startsWith('data:image') && (
                  <button
                    type="button"
                    onClick={() => setPreviewUri(file.uriString)}
                    className="text-xs font-bold text-[var(--primary)] cursor-pointer shrink-0"
                  >
                    {L10n.pick(locale, 'Ko‘rish', 'Открыть', 'Preview')}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
        {files ? (
          <FileList files={files} session={registrySession} />
        ) : (
          <p className="text-xs text-[var(--ink-muted)]">{L10n.text(locale, 'filesNeedNetwork')}</p>
        )}
      </SectionCard>

      {/* Recent inspections count link */}
      <SectionCard title={`${L10n.text(locale, 'inspections')} (${inspections.length})`}>
        {inspections.length === 0 ? (
          <p className="text-xs text-[var(--ink-muted)]">{L10n.text(locale, 'empty')}</p>
        ) : (
          <div className="space-y-2">
            {inspections.slice(0, 3).map((ins) => (
              <div key={ins.id} className="text-xs border-b last:border-b-0 border-[var(--outline)]/30 pb-2 last:pb-0">
                <div className="flex justify-between font-bold text-[var(--ink)]">
                  <span>
                    {ins.inspectorName}
                    {ins.syncStatus && ` · ${L10n.text(locale, ins.syncStatus)}`}
                  </span>
                  <span className="font-mono text-[var(--ink-muted)]">{ins.inspectedAt.slice(0, 10)}</span>
                </div>
                <p className="text-[var(--ink-muted)] mt-0.5">{ins.notes}</p>
              </div>
            ))}
          </div>
        )}
      </SectionCard>

      {/* Action Buttons */}
      <div className="flex flex-wrap gap-2.5">
        {canSubmit && (
          <button
            type="button"
            onClick={() => setSubmitConfirmOpen(true)}
            data-testid="passport_submit_review_button"
            className="flex-1 min-w-[200px] h-12 rounded-xl bg-[var(--primary)] text-[var(--on-primary)] text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <Send className="w-4 h-4" />
            <span>{L10n.text(locale, 'submit')}</span>
          </button>
        )}

        {isRegistryObject && !isQueued && isReviewer && <ReviewActions object={obj} />}

        {isRegistryObject &&
          !isQueued &&
          isReviewer &&
          obj.lifecycle === 'published' &&
          obj.sensitivity === 'public' && (
            <button
              type="button"
              onClick={() => publishForCitizens(obj.id)}
              data-testid="passport_publish_public_button"
              className="flex-1 min-w-[190px] h-12 rounded-xl border border-[var(--primary)] text-[var(--primary)] text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Globe className="w-4 h-4" />
              <span>{L10n.text(locale, 'publishForCitizens')}</span>
            </button>
          )}

        {canEdit && !isQueued && !['submitted', 'under_review'].includes(obj.lifecycle) && (
          <button
            type="button"
            onClick={() => setArchiveConfirmOpen(true)}
            data-testid="passport_archive_button"
            className="min-w-[130px] h-12 px-4 rounded-xl border border-[var(--error)] text-[var(--error)] text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <Archive className="w-4 h-4" />
            <span>{L10n.text(locale, 'archiveObject')}</span>
          </button>
        )}

        {!isQueued && obj.lifecycle === 'published' && (
          <button
            type="button"
            onClick={handleRequestRouteClick}
            data-testid="passport_request_route_button"
            className="flex-1 min-w-[190px] h-12 rounded-xl bg-[var(--primary-container)] text-[var(--on-primary-container)] text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <Navigation className="w-4 h-4" />
            <span>{L10n.text(locale, 'requestRoute')}</span>
          </button>
        )}
      </div>

      <ConfirmDialog
        open={submitConfirmOpen}
        title={L10n.text(locale, 'submit')}
        body={`${obj.code} · ${obj.name}`}
        locale={locale}
        onConfirm={() => {
          submitObjectForReview(obj.id);
          setSubmitConfirmOpen(false);
        }}
        onDismiss={() => setSubmitConfirmOpen(false)}
      />

      <ConfirmDialog
        open={archiveConfirmOpen}
        title={L10n.text(locale, 'archiveObject')}
        body={`${obj.code} · ${obj.name}. ${L10n.text(locale, 'archiveObjectHint')}`}
        locale={locale}
        onConfirm={() => {
          archiveObject(obj.id);
          setArchiveConfirmOpen(false);
        }}
        onDismiss={() => setArchiveConfirmOpen(false)}
      />

      <ModalSheet open={Boolean(previewUri)} onClose={() => setPreviewUri(null)} title={L10n.text(locale, 'attachments')}>
        {previewUri && <img src={previewUri} alt="Attachment preview" className="w-full rounded-xl object-contain max-h-[65vh]" />}
      </ModalSheet>
    </div>
  );
};
