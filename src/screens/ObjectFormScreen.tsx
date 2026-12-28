import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  FilePlus2,
  ImagePlus,
  LocateFixed,
  Lock,
  Save,
  Trash2,
} from 'lucide-react';
import { GeoUtils, allGeometryPoints, localizedCategoryName, localizedRegionName, representativePoint } from '../core/geoUtils';
import {
  applyPassportFields,
  parsePassport,
  passportFieldText,
  passportFieldsFor,
} from '../core/passportFields';
import { isUploadablePhoto, readAttachmentFile } from '../core/attachmentFile';
import { requestBrowserGpsFix } from '../core/locationHelper';
import { L10n } from '../core/localization';
import { useApp } from '../context/AppContext';
import { AppRoute, GeoPoint, InfrastructureObjectEntity, MapViewport, canAccountEditObjects } from '../types/gis';
import { DataRowView, SectionCard } from '../components/CommonComponents';
import { UzbekistanGisCanvas } from '../components/UzbekistanGisCanvas';

export const ObjectFormScreen: React.FC<{
  objectId: string | null;
  onNavigate: (route: AppRoute) => void;
  onDone: (savedId: string) => void;
}> = ({ objectId, onNavigate, onDone }) => {
  const {
    state,
    regions,
    categories,
    getObjectById,
    getDraft,
    saveDraft,
    saveInfrastructureObject,
    showMessage,
  } = useApp();
  const locale = state.locale;
  const draftId = objectId ?? 'new-object';

  const existingObj = useMemo(() => (objectId ? getObjectById(objectId) : null), [objectId, getObjectById]);

  const [step, setStep] = useState(0);
  const [categoryId, setCategoryId] = useState<string>(categories[0]?.id ?? 'fire_hydrant');
  // Employees write in their own region, so a new object starts there.
  const [homeRegion] = useState(
    () => regions.find((r) => r.id === state.account?.regionId) ?? regions[0]
  );
  const [regionId, setRegionId] = useState<string>(homeRegion?.id ?? 'UZ-TK');
  const [geomType, setGeomType] = useState<'Point' | 'LineString' | 'Polygon'>('Point');
  // The point offered at first: it follows the chosen region until the user places another one.
  const [offeredPoint, setOfferedPoint] = useState<GeoPoint>({
    lat: homeRegion?.centerLat ?? 41.3111,
    lon: homeRegion?.centerLon ?? 69.2797,
  });
  const [vertices, setVertices] = useState<GeoPoint[]>([offeredPoint]);
  const [latInput, setLatInput] = useState(offeredPoint.lat.toFixed(5));
  const [lonInput, setLonInput] = useState(offeredPoint.lon.toFixed(5));
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [operationalStatus, setOperationalStatus] = useState('working');
  const [accuracyM, setAccuracyM] = useState<number | null>(null);
  const [isPublic, setIsPublic] = useState(false);
  const [techFields, setTechFields] = useState<Record<string, string>>({});
  const [attachments, setAttachments] = useState<{ filename: string; uriString: string }[]>([]);
  const [saving, setSaving] = useState(false);
  // Set once a save was refused: the next one corrects that queued edit instead of adding another.
  const [refusedId, setRefusedId] = useState<string | null>(null);
  /** The object as it was when the form opened; it can change in the registry in the meantime. */
  const [loaded, setLoaded] = useState<{
    object: InfrastructureObjectEntity;
    vertices: GeoPoint[];
    geomType: string;
  } | null>(null);
  const [pickerViewport, setPickerViewport] = useState<MapViewport>({
    centerLat: 41.31,
    centerLon: 69.27,
    zoom: 6.5,
  });

  // Load once per form: later store changes (saving a draft, background sync) must not reset the user's input
  const loadedDraftIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (loadedDraftIdRef.current === draftId) return;
    const rawDraft = getDraft(draftId);
    // The registry may still be loading.
    if (objectId && !existingObj && !rawDraft) return;
    loadedDraftIdRef.current = draftId;
    if (rawDraft && !existingObj) {
      try {
        const d = JSON.parse(rawDraft) as Record<string, unknown>;
        if (typeof d.categoryId === 'string') setCategoryId(d.categoryId);
        if (typeof d.regionId === 'string') setRegionId(d.regionId);
        if (d.geomType === 'Point' || d.geomType === 'LineString' || d.geomType === 'Polygon') {
          setGeomType(d.geomType);
        }
        if (Array.isArray(d.vertices) && d.vertices.length > 0) {
          setVertices(d.vertices as GeoPoint[]);
          const first = d.vertices[0] as GeoPoint;
          setLatInput(first.lat.toFixed(5));
          setLonInput(first.lon.toFixed(5));
        }
        if (typeof d.code === 'string') setCode(d.code);
        if (typeof d.name === 'string') setName(d.name);
        if (typeof d.description === 'string') setDescription(d.description);
        if (typeof d.operationalStatus === 'string') setOperationalStatus(d.operationalStatus);
        setIsPublic(d.isPublic === true);
        if (d.techFields && typeof d.techFields === 'object') {
          setTechFields(d.techFields as Record<string, string>);
        }
        return;
      } catch {
        // ignore bad draft
      }
    }

    if (existingObj) {
      setCategoryId(existingObj.categoryId);
      setRegionId(existingObj.regionId);
      setCode(existingObj.code);
      setName(existingObj.name);
      setDescription(existingObj.description);
      setOperationalStatus(existingObj.operationalStatus);
      setIsPublic(existingObj.sensitivity === 'public');
      setAccuracyM(existingObj.accuracyM);
      const parsed = GeoUtils.parseGeoJson(existingObj.geometryJson);
      if (!parsed || parsed.type === 'MultiLineString' || parsed.type === 'MultiPolygon') {
        // The form draws one shape; a geometry of several parts is kept unless it is drawn anew.
        setLoaded({ object: existingObj, vertices, geomType });
        if (parsed) {
          const { lat, lon } = representativePoint(parsed);
          setPickerViewport({ centerLat: lat, centerLon: lon, zoom: 7.5 });
        }
      } else {
        setGeomType(parsed.type);
        let pts = allGeometryPoints(parsed);
        // The closing point of a ring is added again on saving.
        if (parsed.type === 'Polygon') pts = pts.slice(0, parsed.rings[0].length - 1);
        setLoaded({ object: existingObj, vertices: pts, geomType: parsed.type });
        if (pts.length > 0) {
          setVertices(pts);
          setLatInput(pts[0].lat.toFixed(5));
          setLonInput(pts[0].lon.toFixed(5));
          setPickerViewport({ centerLat: pts[0].lat, centerLon: pts[0].lon, zoom: 7.5 });
        }
      }
      const passport = parsePassport(existingObj.passportJson);
      setTechFields(
        Object.fromEntries(
          passportFieldsFor(existingObj.categoryId).map((field) => [
            field.key,
            passportFieldText(field, passport[field.key]),
          ])
        )
      );
    }
  }, [existingObj, draftId, geomType, getDraft, objectId, vertices]);

  const activeTechFieldDefs = passportFieldsFor(categoryId);

  // The server accepts only the geometry types of the category; an existing type stays selectable.
  const categoryTypes = categories.find((c) => c.id === categoryId)?.geometryTypesCsv.split(',');
  const geometryTypes = (['Point', 'LineString', 'Polygon'] as const).filter(
    (t) => t === geomType || !categoryTypes || categoryTypes.includes(t)
  );
  // A published object keeps its classification, and a stricter one is not for this form to lift.
  const canClassify =
    !loaded ||
    (loaded.object.lifecycle !== 'published' &&
      ['public', 'internal'].includes(loaded.object.sensitivity));
  const minVertices = geomType === 'Polygon' ? 3 : geomType === 'LineString' ? 2 : 1;

  const handleCategoryChange = (nextId: string) => {
    setCategoryId(nextId);
    const types = categories.find((c) => c.id === nextId)?.geometryTypesCsv.split(',') ?? [];
    if (types.length > 0 && !types.includes(geomType)) {
      setGeomType(types[0] as typeof geomType);
      if (types[0] === 'Point') setVertices((prev) => prev.slice(0, 1));
    }
  };

  const previewMarker = useMemo(() => {
    if (geomType === 'Point') {
      const p = vertices[0] ?? { lat: 41.31, lon: 69.27 };
      return GeoUtils.encodeGeoJson('Point', [p]);
    }
    if (geomType === 'LineString' && vertices.length >= 2) {
      return GeoUtils.encodeGeoJson('LineString', vertices);
    }
    if (geomType === 'Polygon' && vertices.length >= 3) {
      return GeoUtils.encodeGeoJson('Polygon', vertices);
    }
    return GeoUtils.encodeGeoJson('Point', [vertices[0] ?? { lat: 41.31, lon: 69.27 }]);
  }, [geomType, vertices]);

  if (!canAccountEditObjects(state.account)) {
    return (
      <div className="flex-1 h-full flex flex-col items-center justify-center p-6 text-center gap-4">
        <Lock className="w-12 h-12 text-[var(--primary)]" />
        <p className="text-base font-semibold text-[var(--ink)] max-w-md">
          {L10n.text(locale, 'employeeRequiredForAdd')}
        </p>
        <button
          type="button"
          onClick={() => onNavigate({ name: 'auth' })}
          className="px-5 py-3 rounded-xl bg-[var(--primary)] text-[var(--on-primary)] text-sm font-bold cursor-pointer"
        >
          {L10n.text(locale, 'login')}
        </button>
      </div>
    );
  }

  const handleSaveDraftClick = () => {
    saveDraft(
      draftId,
      JSON.stringify({
        categoryId,
        regionId,
        geomType,
        vertices,
        code,
        name,
        description,
        operationalStatus,
        isPublic,
        techFields,
      })
    );
    showMessage(L10n.text(locale, 'saveDraft'));
  };

  const handleCaptureGps = async () => {
    const fix = await requestBrowserGpsFix();
    if (!fix) {
      showMessage(L10n.text(locale, 'gpsUnavailableMsg'));
      return;
    }
    setLatInput(fix.point.lat.toFixed(5));
    setLonInput(fix.point.lon.toFixed(5));
    setAccuracyM(fix.accuracyMeters);
    if (geomType === 'Point') {
      setVertices([fix.point]);
    } else {
      setVertices((prev) => [...prev, fix.point]);
    }
    setPickerViewport({ centerLat: fix.point.lat, centerLon: fix.point.lon, zoom: 9 });
  };

  const handleAddManualPoint = () => {
    const lat = Number(latInput);
    const lon = Number(lonInput);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
    const pt = { lat, lon };
    setAccuracyM(null);
    if (geomType === 'Point') {
      setVertices([pt]);
    } else {
      setVertices((prev) => [...prev, pt]);
    }
    setPickerViewport((vp) => ({ ...vp, centerLat: lat, centerLon: lon }));
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    Array.from(files).forEach((file) => {
      readAttachmentFile(file)
        .then((uriString) => {
          if (isUploadablePhoto(uriString) || uriString.startsWith('data:application/pdf;base64,')) {
            setAttachments((prev) => [...prev, { filename: file.name, uriString }]);
          } else {
            showMessage(`${file.name}: ${L10n.text(locale, 'fileTypeRefusedMsg')}`);
          }
        })
        .catch(() => showMessage(`${file.name}: ${L10n.text(locale, 'fileReadFailedMsg')}`));
    });
    e.target.value = '';
  };

  const handleFinalSave = async () => {
    if (objectId && loadedDraftIdRef.current !== draftId) {
      showMessage(L10n.text(locale, 'objectUnavailableMsg'));
      return;
    }
    if (vertices.length < minVertices) {
      showMessage(L10n.text(locale, 'geometryIncompleteMsg'));
      setStep(1);
      return;
    }
    const passport = applyPassportFields(
      loaded?.object.categoryId === categoryId ? parsePassport(loaded.object.passportJson) : {},
      categoryId,
      techFields
    );
    setSaving(true);
    const res = await saveInfrastructureObject({
      existingId: refusedId ?? objectId,
      baseVersion: loaded?.object.version ?? null,
      code: code.trim() || `FVV-${Date.now().toString().slice(-5)}`,
      name: name.trim() || 'Infratuzilma obyekti',
      description: description.trim(),
      categoryId,
      regionId,
      geometryJson:
        loaded && vertices === loaded.vertices && geomType === loaded.geomType
          ? loaded.object.geometryJson
          : previewMarker,
      operationalStatus,
      passportJson: JSON.stringify(passport),
      accuracyM,
      sensitivity: canClassify ? (isPublic ? 'public' : 'internal') : undefined,
      attachments,
    });
    setSaving(false);
    if (!res) return;
    if (res.status === 'refused') {
      // The reason is on screen; the files are already kept with the queued edit.
      setRefusedId(res.objectId);
      setAttachments([]);
      return;
    }
    if (res.status === 'queued') showMessage(L10n.text(locale, 'queued_offline'));
    if (res.status === 'saved') showMessage(`${L10n.text(locale, 'save')}: ${code.trim()}`);
    onDone(res.objectId);
  };

  const canProceed =
    step === 1 ? vertices.length >= minVertices : step !== 2 || (code.trim().length > 0 && name.trim().length > 0);

  return (
    <div className="max-w-3xl mx-auto p-4 sm:p-6 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-xl font-extrabold text-[var(--ink)]">
            {existingObj ? L10n.text(locale, 'edit') : L10n.text(locale, 'addRegistryItem')}
          </h2>
          <p className="text-xs text-[var(--ink-muted)] tabular-nums">
            {L10n.pick(locale, 'Bosqich', 'Шаг', 'Step')} {step + 1} / 6
          </p>
        </div>
        <button
          type="button"
          onClick={handleSaveDraftClick}
          data-testid="object_form_save_draft"
          className="px-3.5 py-2 rounded-xl border border-[var(--outline)] text-xs font-bold text-[var(--ink)] inline-flex items-center gap-1.5 hover:bg-[var(--surface-elevated)] cursor-pointer"
        >
          <Save className="w-3.5 h-3.5 text-[var(--primary)]" />
          <span>{L10n.text(locale, 'saveDraft')}</span>
        </button>
      </div>

      {/* Step progress indicator */}
      <div className="grid grid-cols-6 gap-1.5">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <button
            key={i}
            type="button"
            onClick={() => setStep(i)}
            aria-label={`Step ${i + 1}`}
            className={`h-2 rounded-full transition-colors cursor-pointer ${
              i <= step ? 'bg-[var(--primary)]' : 'bg-[var(--outline)]/45'
            }`}
          />
        ))}
      </div>

      {step === 0 && (
        <SectionCard title={`${L10n.text(locale, 'category')} & ${L10n.text(locale, 'region')}`}>
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-[var(--ink-muted)] mb-1.5">
                {L10n.text(locale, 'category')}
              </label>
              <select
                value={categoryId}
                onChange={(e) => handleCategoryChange(e.target.value)}
                data-testid="form_category_select"
                className="w-full h-11 rounded-xl border border-[var(--outline)] bg-[var(--bg)] px-3 text-sm text-[var(--ink)]"
              >
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {localizedCategoryName(cat, locale)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--ink-muted)] mb-1.5">
                {L10n.text(locale, 'region')}
              </label>
              <select
                value={regionId}
                onChange={(e) => {
                  setRegionId(e.target.value);
                  const reg = regions.find((r) => r.id === e.target.value);
                  if (reg) {
                    setPickerViewport({ centerLat: reg.centerLat, centerLon: reg.centerLon, zoom: 5.5 });
                    if (vertices.length === 1 && vertices[0] === offeredPoint) {
                      const center = { lat: reg.centerLat, lon: reg.centerLon };
                      setOfferedPoint(center);
                      setVertices([center]);
                      setLatInput(center.lat.toFixed(5));
                      setLonInput(center.lon.toFixed(5));
                    }
                  }
                }}
                data-testid="form_region_select"
                className="w-full h-11 rounded-xl border border-[var(--outline)] bg-[var(--bg)] px-3 text-sm text-[var(--ink)]"
              >
                {regions.map((r) => (
                  <option key={r.id} value={r.id}>
                    {localizedRegionName(r, locale)}
                  </option>
                ))}
              </select>
            </div>
            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={isPublic}
                disabled={!canClassify}
                onChange={(e) => setIsPublic(e.target.checked)}
                data-testid="form_public_checkbox"
                className="mt-0.5 w-4 h-4 accent-[var(--primary)]"
              />
              <span className="text-xs text-[var(--ink)]">
                <span className="block font-bold">{L10n.text(locale, 'mayBePublic')}</span>
                <span className="text-[var(--ink-muted)]">{L10n.text(locale, 'mayBePublicHint')}</span>
              </span>
            </label>
          </div>
        </SectionCard>
      )}

      {step === 1 && (
        <SectionCard title={L10n.text(locale, 'geometry')}>
          <div className="space-y-3.5">
            {loaded?.object.geometryJson.includes('"Multi') && vertices === loaded.vertices && (
              <p className="rounded-xl bg-[var(--tertiary-container)] text-[var(--on-tertiary-container)] p-3 text-xs font-semibold">
                {L10n.text(locale, 'multiGeometryKeptMsg')}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {geometryTypes.map((t) => {
                const labelKey = t === 'Point' ? 'point' : t === 'LineString' ? 'line' : 'polygon';
                const active = geomType === t;
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => {
                      setGeomType(t);
                      if (t === 'Point' && vertices.length > 1) {
                        setVertices([vertices[0]]);
                      }
                    }}
                    className={`px-3.5 py-2 rounded-xl text-xs font-bold border cursor-pointer ${
                      active
                        ? 'bg-[var(--primary)] text-[var(--on-primary)] border-[var(--primary)]'
                        : 'bg-[var(--surface-elevated)]/60 text-[var(--ink)] border-[var(--outline)]/50'
                    }`}
                  >
                    {L10n.text(locale, labelKey)}
                  </button>
                );
              })}

              <button
                type="button"
                onClick={handleCaptureGps}
                className="ml-auto px-3.5 py-2 rounded-xl bg-[var(--primary-container)] text-[var(--on-primary-container)] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <LocateFixed className="w-3.5 h-3.5" />
                <span>{L10n.text(locale, 'gps')}</span>
              </button>
            </div>

            <div className="h-64 rounded-2xl overflow-hidden border border-[var(--outline)]/60 relative">
              <UzbekistanGisCanvas
                markers={[]}
                regions={regions}
                localeCode={locale}
                darkTheme={state.darkTheme}
                viewport={pickerViewport}
                onViewportChange={setPickerViewport}
                measurePoints={geomType !== 'Point' ? vertices : []}
                routePoints={[]}
                routeIsWarning={false}
                userLocation={null}
                emergencyPin={vertices[0] ?? null}
                downloadPreviewBounds={null}
                savedAreaBounds={[]}
                selectedObjectId={null}
                onMarkerTap={() => {}}
                onClusterTap={() => {}}
                onMapTap={(pt) => {
                  setAccuracyM(null);
                  setLatInput(pt.lat.toFixed(5));
                  setLonInput(pt.lon.toFixed(5));
                  if (geomType === 'Point') {
                    setVertices([pt]);
                  } else {
                    setVertices((prev) => [...prev, pt]);
                  }
                }}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-end">
              <div>
                <label className="block text-[11px] text-[var(--ink-muted)] mb-1">
                  {L10n.text(locale, 'latitude')}
                </label>
                <input
                  type="number"
                  step="0.0001"
                  value={latInput}
                  onChange={(e) => setLatInput(e.target.value)}
                  className="w-full h-10 rounded-xl border border-[var(--outline)] bg-[var(--bg)] px-3 text-sm font-mono text-[var(--ink)]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[var(--ink-muted)] mb-1">
                  {L10n.text(locale, 'longitude')}
                </label>
                <input
                  type="number"
                  step="0.0001"
                  value={lonInput}
                  onChange={(e) => setLonInput(e.target.value)}
                  className="w-full h-10 rounded-xl border border-[var(--outline)] bg-[var(--bg)] px-3 text-sm font-mono text-[var(--ink)]"
                />
              </div>
              <button
                type="button"
                onClick={handleAddManualPoint}
                className="h-10 rounded-xl bg-[var(--surface-elevated)] border border-[var(--outline)] text-xs font-bold text-[var(--ink)] cursor-pointer"
              >
                {geomType === 'Point'
                  ? L10n.pick(locale, 'Nuqtani qo‘llash', 'Применить точку', 'Set point')
                  : L10n.pick(locale, 'Nuqta qo‘shish', 'Добавить вершину', 'Add vertex')}
              </button>
            </div>

            {vertices.length > 0 && (
              <div className="space-y-1.5 max-h-36 overflow-y-auto">
                {vertices.map((v, idx) => (
                  <div
                    key={`${v.lat}-${v.lon}-${idx}`}
                    className="flex items-center justify-between px-3 py-1.5 rounded-xl bg-[var(--surface-elevated)]/55 text-xs font-mono text-[var(--ink)]"
                  >
                    <span>
                      #{idx + 1}: {v.lat.toFixed(5)}°, {v.lon.toFixed(5)}°
                    </span>
                    {vertices.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setVertices((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-[var(--error)] p-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </SectionCard>
      )}

      {step === 2 && (
        <SectionCard title={L10n.pick(locale, 'Asosiy ma’lumotlar', 'Основные данные', 'Basic details')}>
          <div className="space-y-3.5">
            <div>
              <label className="block text-xs font-semibold text-[var(--ink-muted)] mb-1">
                {L10n.text(locale, 'codeLabel')} *
              </label>
              <input
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="FH-TK-099"
                data-testid="form_code_input"
                className="w-full h-11 rounded-xl border border-[var(--outline)] bg-[var(--bg)] px-3.5 text-sm font-mono text-[var(--ink)]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--ink-muted)] mb-1">
                {L10n.text(locale, 'objectName')} *
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                data-testid="form_name_input"
                className="w-full h-11 rounded-xl border border-[var(--outline)] bg-[var(--bg)] px-3.5 text-sm text-[var(--ink)]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--ink-muted)] mb-1">
                {L10n.text(locale, 'description')}
              </label>
              <textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                data-testid="form_desc_input"
                className="w-full rounded-xl border border-[var(--outline)] bg-[var(--bg)] p-3 text-sm text-[var(--ink)]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--ink-muted)] mb-1.5">
                {L10n.text(locale, 'status')}
              </label>
              <div className="flex flex-wrap gap-2">
                {['working', 'faulty', 'under_maintenance', 'temporarily_unavailable', 'unknown'].map(
                  (st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setOperationalStatus(st)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer ${
                        operationalStatus === st
                          ? 'bg-[var(--primary)] text-[var(--on-primary)] border-[var(--primary)]'
                          : 'bg-[var(--surface-elevated)]/55 text-[var(--ink)] border-[var(--outline)]/50'
                      }`}
                    >
                      {L10n.text(locale, st)}
                    </button>
                  )
                )}
              </div>
            </div>
          </div>
        </SectionCard>
      )}

      {step === 3 && (
        <SectionCard title={L10n.text(locale, 'technicalPassport')}>
          <div className="space-y-3">
            {activeTechFieldDefs.map((field) => (
              <div key={field.key}>
                <label className="block text-xs font-semibold text-[var(--ink-muted)] mb-1">
                  {L10n.pick(locale, field.labelUz, field.labelRu, field.labelEn)}
                </label>
                <input
                  type={field.kind === 'datetime' ? 'date' : field.kind}
                  min={field.kind === 'number' ? 0 : undefined}
                  step={field.kind === 'number' ? 'any' : undefined}
                  data-testid={`form_passport_${field.key}`}
                  value={techFields[field.key] ?? ''}
                  placeholder={field.placeholder ?? ''}
                  onChange={(e) =>
                    setTechFields((prev) => ({ ...prev, [field.key]: e.target.value }))
                  }
                  className="w-full h-11 rounded-xl border border-[var(--outline)] bg-[var(--bg)] px-3.5 text-sm text-[var(--ink)]"
                />
              </div>
            ))}
          </div>
        </SectionCard>
      )}

      {step === 4 && (
        <SectionCard title={L10n.text(locale, 'attachments')}>
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2.5">
              <label className="px-4 py-2.5 rounded-xl bg-[var(--primary-container)] text-[var(--on-primary-container)] text-xs font-bold inline-flex items-center gap-2 cursor-pointer">
                <ImagePlus className="w-4 h-4" />
                <span>{L10n.text(locale, 'addPhoto')}</span>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={handleFileUpload}
                  className="hidden"
                />
              </label>

              <label className="px-4 py-2.5 rounded-xl border border-[var(--outline)] text-xs font-bold text-[var(--ink)] inline-flex items-center gap-2 cursor-pointer">
                <FilePlus2 className="w-4 h-4" />
                <span>{L10n.text(locale, 'addFile')}</span>
                <input
                  type="file"
                  accept=".pdf,image/*"
                  data-testid="form_file_input"
                  multiple
                  onChange={handleFileUpload}
                  className="hidden"
                />
              </label>
            </div>

            <p className="text-[11px] text-[var(--ink-muted)]">
              {L10n.text(locale, 'attachmentsHint')}
            </p>
            {attachments.length === 0 ? (
              <p className="text-xs text-[var(--ink-muted)]">{L10n.text(locale, 'empty')}</p>
            ) : (
              <div className="space-y-2">
                {attachments.map((att, idx) => (
                  <div
                    key={`${att.filename}-${idx}`}
                    className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-[var(--surface-elevated)]/55 border border-[var(--outline)]/40"
                  >
                    <span className="text-xs font-semibold text-[var(--ink)] truncate">
                      {att.filename}
                    </span>
                    <button
                      type="button"
                      onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-[var(--error)] p-1 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </SectionCard>
      )}

      {step === 5 && (
        <SectionCard title={L10n.text(locale, 'review')}>
          <div className="divide-y divide-[var(--outline)]/35">
            <DataRowView label={L10n.text(locale, 'codeLabel')} value={code || '—'} mono />
            <DataRowView label={L10n.text(locale, 'objectName')} value={name || '—'} />
            <DataRowView
              label={L10n.text(locale, 'category')}
              value={
                categories.find((c) => c.id === categoryId)
                  ? localizedCategoryName(categories.find((c) => c.id === categoryId)!, locale)
                  : categoryId
              }
            />
            <DataRowView
              label={L10n.text(locale, 'region')}
              value={
                regions.find((r) => r.id === regionId)
                  ? localizedRegionName(regions.find((r) => r.id === regionId)!, locale)
                  : regionId
              }
            />
            <DataRowView label={L10n.text(locale, 'status')} value={L10n.text(locale, operationalStatus)} />
            <DataRowView
              label={L10n.text(locale, 'geometry')}
              value={`${geomType} (${vertices.length})`}
              mono
            />
            <DataRowView label={L10n.text(locale, 'attachments')} value={attachments.length} mono />
          </div>
        </SectionCard>
      )}

      <div className="flex items-center justify-between gap-3 pt-2">
        <button
          type="button"
          onClick={() => (step > 0 ? setStep(step - 1) : onNavigate({ name: 'registry' }))}
          className="h-12 px-5 rounded-xl border border-[var(--outline)] text-sm font-semibold text-[var(--ink)] inline-flex items-center gap-2 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{step > 0 ? L10n.pick(locale, 'Oldingi', 'Назад', 'Back') : L10n.text(locale, 'cancel')}</span>
        </button>

        {step < 5 ? (
          <button
            type="button"
            disabled={!canProceed}
            onClick={() => setStep(step + 1)}
            data-testid="form_next_step_button"
            className="h-12 px-6 rounded-xl bg-[var(--primary)] text-[var(--on-primary)] text-sm font-bold inline-flex items-center gap-2 hover:opacity-95 cursor-pointer disabled:opacity-45"
          >
            <span>{L10n.text(locale, 'continue')}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void handleFinalSave()}
            disabled={saving}
            data-testid="form_submit_save_button"
            className="h-12 px-6 rounded-xl bg-[var(--primary)] text-[var(--on-primary)] text-sm font-bold inline-flex items-center gap-2 hover:opacity-95 cursor-pointer disabled:opacity-45"
          >
            <Check className="w-4 h-4" />
            <span>{L10n.text(locale, 'save')}</span>
          </button>
        )}
      </div>
    </div>
  );
};
