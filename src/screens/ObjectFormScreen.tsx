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
  lacksMeasurementDate,
  parsePassport,
  passportFieldText,
  passportFieldsFor,
} from '../core/passportFields';
import { isUploadablePhoto, readAttachmentFile } from '../core/attachmentFile';
import { measureLocation } from '../core/locationHelper';
import { L10n } from '../core/localization';
import { googleZoomToCanvasZoom } from '../core/mapsConfig';
import { useApp } from '../context/AppContext';
import { AppRoute, GeoPoint, GisRegistryItem, InfrastructureObjectEntity, MapViewport, canAccountEditObjects } from '../types/gis';
import { DataRowView, SectionCard } from '../components/CommonComponents';
import { LocationPicker } from '../components/LocationPicker';

/** Two hydrants are not this close to each other; the second one is probably a repeated entry. */
const SAME_PLACE_M = 30;
const POOR_ACCURACY_M = 10;

const closeUp = ({ lat, lon }: GeoPoint): MapViewport => ({
  centerLat: lat,
  centerLon: lon,
  zoom: googleZoomToCanvasZoom(17),
});

const isNearUzbekistan = ({ lat, lon }: GeoPoint) => lat >= 37 && lat <= 45.7 && lon >= 55.9 && lon <= 73.2;

/** Today in Uzbekistan as yyyy-mm-dd. */
const localToday = () => new Date(Date.now() + 5 * 3_600_000).toISOString().slice(0, 10);

export const ObjectFormScreen: React.FC<{
  objectId: string | null;
  /** Opens at the map, to correct where the object is. */
  atLocation?: boolean;
  onNavigate: (route: AppRoute) => void;
  onDone: (savedId: string) => void;
}> = ({ objectId, atLocation = false, onNavigate, onDone }) => {
  const {
    state,
    regions,
    categories,
    mapMarkers,
    getObjectById,
    getDraft,
    saveDraft,
    saveInfrastructureObject,
    showMessage,
  } = useApp();
  const locale = state.locale;
  const draftId = objectId ?? 'new-object';

  const existingObj = useMemo(() => (objectId ? getObjectById(objectId) : null), [objectId, getObjectById]);

  const [step, setStep] = useState(atLocation ? 1 : 0);
  const [categoryId, setCategoryId] = useState('fire_hydrant');
  // Employees write in their own region, so a new object starts there.
  const [homeRegion] = useState(
    () => regions.find((r) => r.id === state.account?.regionId) ?? regions[0]
  );
  const [regionId, setRegionId] = useState<string>(homeRegion?.id ?? 'UZ-TK');
  const [geomType, setGeomType] = useState<'Point' | 'LineString' | 'Polygon'>('Point');
  // Empty until the user places the object: a place offered by the form would be saved as if it were real.
  const [vertices, setVertices] = useState<GeoPoint[]>([]);
  const [latInput, setLatInput] = useState('');
  const [lonInput, setLonInput] = useState('');
  /** The accuracy reached so far while GPS is measuring; null when it is not. */
  const [measuring, setMeasuring] = useState<{ accuracyM: number | null } | null>(null);
  const [tappedNeighbour, setTappedNeighbour] = useState<GisRegistryItem | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [address, setAddress] = useState('');
  // Chosen by the user: nobody may take an unchecked hydrant for a working one.
  const [operationalStatus, setOperationalStatus] = useState('');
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
    centerLat: homeRegion?.centerLat ?? 41.31,
    centerLon: homeRegion?.centerLon ?? 69.27,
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
          setLatInput(first.lat.toFixed(6));
          setLonInput(first.lon.toFixed(6));
          setPickerViewport(closeUp(first));
        }
        if (typeof d.accuracyM === 'number') setAccuracyM(d.accuracyM);
        if (typeof d.address === 'string') setAddress(d.address);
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
      setAddress(existingObj.address ?? '');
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
          setLatInput(pts[0].lat.toFixed(6));
          setLonInput(pts[0].lon.toFixed(6));
          setPickerViewport(closeUp(pts[0]));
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
  // A kept geometry of several parts is not drawn by the form.
  const isPlaced = vertices.length >= minVertices || (loaded !== null && vertices === loaded.vertices);
  const isStepComplete = (s: number) =>
    s === 1
      ? isPlaced
      : s === 2
      ? Boolean(code.trim() && name.trim() && operationalStatus)
      : s !== 3 || !lacksMeasurementDate(categoryId, techFields);

  const neighbours = useMemo(
    () => mapMarkers.filter((m) => m.categoryId === categoryId && m.id !== objectId),
    [mapMarkers, categoryId, objectId]
  );
  const place = geomType === 'Point' ? vertices[0] : undefined;
  const closeNeighbour = useMemo(() => {
    if (tappedNeighbour) return tappedNeighbour;
    if (!place) return null;
    return (
      neighbours.find((m) => GeoUtils.distanceMeters(place, m.markerCoordinate) <= SAME_PLACE_M) ?? null
    );
  }, [tappedNeighbour, neighbours, place]);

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
        address,
        accuracyM,
        isPublic,
        techFields,
      })
    );
    showMessage(L10n.text(locale, 'saveDraft'));
  };

  const placeVertex = (point: GeoPoint, accuracy: number | null) => {
    setTappedNeighbour(null);
    setAccuracyM(accuracy);
    setLatInput(point.lat.toFixed(6));
    setLonInput(point.lon.toFixed(6));
    setVertices((prev) => (geomType === 'Point' ? [point] : [...prev, point]));
  };

  const handleCaptureGps = async () => {
    setMeasuring({ accuracyM: null });
    const fix = await measureLocation((accuracy) => setMeasuring({ accuracyM: accuracy }));
    setMeasuring(null);
    if (!fix) {
      showMessage(L10n.text(locale, 'gpsUnavailableMsg'));
      return;
    }
    placeVertex(fix.point, fix.accuracyMeters);
    setPickerViewport(closeUp(fix.point));
  };

  const handleAddManualPoint = () => {
    const point = { lat: Number(latInput), lon: Number(lonInput) };
    if (!isNearUzbekistan(point)) {
      showMessage(L10n.text(locale, 'outsideUzbekistan'));
      return;
    }
    placeVertex(point, null);
    setPickerViewport(closeUp(point));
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
    const incomplete = [1, 2, 3].find((s) => !isStepComplete(s));
    if (incomplete !== undefined) {
      showMessage(L10n.text(locale, 'formIncomplete'));
      setStep(incomplete);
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
      code: code.trim(),
      name: name.trim(),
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
      address,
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
                  if (reg && vertices.length === 0) {
                    setPickerViewport({ centerLat: reg.centerLat, centerLon: reg.centerLon, zoom: 5.5 });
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
                onClick={() => void handleCaptureGps()}
                disabled={measuring !== null}
                data-testid="form_gps_button"
                className="ml-auto h-11 px-4 rounded-xl bg-[var(--primary)] text-[var(--on-primary)] text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <LocateFixed className="w-4 h-4" />
                <span>{L10n.text(locale, 'gps')}</span>
              </button>
            </div>

            <p data-testid="form_location_hint" className="text-xs font-semibold text-[var(--ink)]">
              {measuring
                ? `${L10n.text(locale, 'measuringLocation')}${
                    measuring.accuracyM === null ? '' : ` ±${Math.round(measuring.accuracyM)} m`
                  }`
                : accuracyM !== null && isPlaced
                ? `GPS: ±${Math.round(accuracyM)} m. ${
                    accuracyM > POOR_ACCURACY_M ? L10n.text(locale, 'gpsInaccurate') : ''
                  }`
                : L10n.text(locale, 'placeOnMap')}
            </p>

            <LocationPicker
              vertices={vertices}
              isPoint={geomType === 'Point'}
              neighbours={neighbours}
              viewport={pickerViewport}
              onViewportChange={setPickerViewport}
              onPick={(point) => placeVertex(point, null)}
              onNeighbourTap={setTappedNeighbour}
            />

            {closeNeighbour && (
              <div
                data-testid="form_close_neighbour"
                className="rounded-xl bg-[var(--tertiary-container)] text-[var(--on-tertiary-container)] p-3 flex items-center gap-3"
              >
                <p className="text-xs font-semibold flex-1 min-w-0">
                  {L10n.text(locale, 'alreadyRegistered')}:{' '}
                  {[closeNeighbour.code, closeNeighbour.name].filter(Boolean).join(' · ')}
                  {place &&
                    ` (${Math.round(GeoUtils.distanceMeters(place, closeNeighbour.markerCoordinate))} m)`}
                </p>
                <button
                  type="button"
                  onClick={() =>
                    onNavigate({ name: 'objectForm', objectId: closeNeighbour.id, atLocation: true })
                  }
                  data-testid="form_edit_neighbour"
                  className="shrink-0 h-10 px-3 rounded-xl border border-current text-xs font-bold cursor-pointer"
                >
                  {L10n.text(locale, 'editExisting')}
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-end">
              <div>
                <label className="block text-[11px] text-[var(--ink-muted)] mb-1">
                  {L10n.text(locale, 'latitude')}
                </label>
                <input
                  type="number"
                  step="any"
                  data-testid="form_lat_input"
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
                  step="any"
                  data-testid="form_lon_input"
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
                      #{idx + 1}: {v.lat.toFixed(6)}°, {v.lon.toFixed(6)}°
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
                {L10n.text(locale, 'address')}
              </label>
              <input
                type="text"
                maxLength={400}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                data-testid="form_address_input"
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
                {L10n.text(locale, 'status')} *
              </label>
              <div className="flex flex-wrap gap-2">
                {['working', 'faulty', 'under_maintenance', 'temporarily_unavailable', 'unknown'].map(
                  (st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setOperationalStatus(st)}
                      data-testid={`form_status_${st}`}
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
            {!isStepComplete(3) && (
              <p data-testid="form_measurement_hint" className="text-xs font-semibold text-[var(--error)]">
                {L10n.text(locale, 'measurementNeedsDate')}
              </p>
            )}
            {activeTechFieldDefs.map((field) => (
              <div key={field.key}>
                <label className="block text-xs font-semibold text-[var(--ink-muted)] mb-1">
                  {L10n.pick(locale, field.labelUz, field.labelRu, field.labelEn)}
                </label>
                {field.options ? (
                  <select
                    data-testid={`form_passport_${field.key}`}
                    value={techFields[field.key] ?? ''}
                    onChange={(e) =>
                      setTechFields((prev) => ({ ...prev, [field.key]: e.target.value }))
                    }
                    className="w-full h-11 rounded-xl border border-[var(--outline)] bg-[var(--bg)] px-3 text-sm text-[var(--ink)]"
                  >
                    <option value="">—</option>
                    {field.options.map((o) => (
                      <option key={o.value} value={o.value}>
                        {L10n.pick(locale, o.labelUz, o.labelRu, o.labelEn)}
                      </option>
                    ))}
                    {/* A value written before there were choices stays as it is. */}
                    {techFields[field.key] &&
                      !field.options.some((o) => o.value === techFields[field.key]) && (
                        <option value={techFields[field.key]}>{techFields[field.key]}</option>
                      )}
                  </select>
                ) : (
                  <input
                    type={field.kind === 'datetime' ? 'date' : field.kind}
                    max={field.key === 'measurement_date' ? localToday() : undefined}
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
                )}
                {field.key.endsWith('_kpa') && Number(techFields[field.key]) > 0 && (
                  <p className="mt-1 text-xs text-[var(--ink-muted)] tabular-nums">
                    = {(Number(techFields[field.key]) / 100).toFixed(2)} bar
                  </p>
                )}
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
            <DataRowView label={L10n.text(locale, 'status')} value={operationalStatus ? L10n.text(locale, operationalStatus) : '—'} />
            <DataRowView label={L10n.text(locale, 'address')} value={address || '—'} />
            <DataRowView
              label={L10n.text(locale, 'geometry')}
              value={
                geomType === 'Point' && vertices[0]
                  ? `${vertices[0].lat.toFixed(6)}, ${vertices[0].lon.toFixed(6)}${
                      accuracyM === null ? '' : ` (±${Math.round(accuracyM)} m)`
                    }`
                  : `${geomType} (${vertices.length})`
              }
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
            disabled={!isStepComplete(step)}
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
