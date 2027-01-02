import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CloudDownload,
  CloudUpload,
  Crosshair,
  Flame,
  Globe,
  Layers,
  Loader2,
  LocateFixed,
  MapPin,
  Minus,
  Navigation,
  Phone,
  Plus,
  RotateCcw,
  Route,
  Ruler,
  Satellite,
  TrainFront,
  X,
} from 'lucide-react';
import { GeoUtils, localizedCategoryName, localizedRegionName } from '../core/geoUtils';
import {
  GpsFailureReason,
  LocationFix,
  getGpsErrorMessage,
  requestBrowserLocation,
} from '../core/locationHelper';
import { L10n, apiErrorText } from '../core/localization';
import {
  OfflineAreaRecord,
  OfflineTileEstimator,
  TILE_DETAIL_PRESETS,
  TileDetailPreset,
  boundsCenter,
} from '../core/offlineMapManager';
import { RoadDirections, hazardsAlong, loadDirections } from '../data/directionsApi';
import { getGoogleMapsApiKey, googleZoomToCanvasZoom } from '../core/mapsConfig';
import { useApp } from '../context/AppContext';
import {
  AppRoute,
  BaseMapType,
  DEFAULT_VIEWPORT,
  GeoPoint,
  GisRegistryItem,
  MapDetailLayer,
  MapViewport,
  MarkerCluster,
  RegistryCategoryGroup,
  canAccountEditObjects,
} from '../types/gis';
import {
  CategoryIcon,
  DataRowView,
  ModalSheet,
  StatusPill,
  triggerPhoneCall,
} from '../components/CommonComponents';
import { DownloadAreaMode, DownloadAreaSheet } from '../components/DownloadAreaSheet';
import { emergencyCategory, reportNumber } from '../core/reports';
import { EmergencyReportSheet } from '../components/EmergencyReportSheet';
import { GisMapViewport } from '../components/GisMapViewport';
import { NearestHydrantPanel } from '../components/NearestHydrantPanel';
import { MapLayersStrip } from '../components/MapLayersStrip';
import { MapSearchOverlay } from '../components/MapSearchOverlay';
import { PathfindingSheet } from '../components/PathfindingSheet';
import { RegistryMarkerDetailSheet } from '../components/RegistryMarkerDetailSheet';
import { StreetViewModal } from '../components/StreetViewModal';

const ALL_GROUPS: RegistryCategoryGroup[] = ['INFRASTRUCTURE', 'HAZARDS', 'EQUIPMENT'];

function formatDistanceMeters(meters: number): string {
  return meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(2)} km`;
}

/** Shows both places in the upper part of the map, above the hydrant panel. */
function viewportAbovePanel(a: GeoPoint, b: GeoPoint): MapViewport {
  // Metres per pixel at the latitude of Uzbekistan are 59 000 / 2^zoom.
  const zoom = Math.max(6, Math.min(17, Math.log2((59_000 * 140) / Math.max(GeoUtils.distanceMeters(a, b), 1))));
  const shiftM = (window.innerHeight * 0.12 * 59_000) / 2 ** zoom;
  return {
    centerLat: (a.lat + b.lat) / 2 - shiftM / 111_195,
    centerLon: (a.lon + b.lon) / 2,
    zoom: googleZoomToCanvasZoom(zoom),
  };
}

export const MapScreen: React.FC<{
  onNavigate: (route: AppRoute) => void;
  findHydrant?: boolean;
}> = ({ onNavigate, findHydrant = false }) => {
  const {
    state,
    regions,
    categories,
    mapMarkers,
    allObjects,
    getObjectById,
    syncQueue,
    savedOfflineAreas,
    submitReport,
    startOfflineAreaDownload,
    toggleOfflineAreaPauseResume,
    deleteOfflineArea,
    showMessage,
  } = useApp();
  const locale = state.locale;

  const [viewport, setViewport] = useState<MapViewport>(DEFAULT_VIEWPORT);
  const [searchQuery, setSearchQuery] = useState('');
  const [visibleGroups, setVisibleGroups] = useState<Set<RegistryCategoryGroup>>(
    () => new Set(ALL_GROUPS)
  );
  const [regionFilterId, setRegionFilterId] = useState<string>('ALL');
  const [categoryFilterId, setCategoryFilterId] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  const [selectedMarker, setSelectedMarker] = useState<GisRegistryItem | null>(null);
  const [clusterModal, setClusterModal] = useState<MarkerCluster | null>(null);
  const [markersListOpen, setMarkersListOpen] = useState(false);
  const [layersModalOpen, setLayersModalOpen] = useState(false);
  const [layersStripOpen, setLayersStripOpen] = useState(true);
  const [baseMapType, setBaseMapType] = useState<BaseMapType>('standard');
  const [activeDetails, setActiveDetails] = useState<Set<MapDetailLayer>>(
    () => new Set<MapDetailLayer>()
  );
  const [streetViewPoint, setStreetViewPoint] = useState<GeoPoint | null>(null);
  /** Live traffic and street panoramas exist only in Google Maps. */
  const hasGoogleMap = !state.isEffectiveOffline && Boolean(getGoogleMapsApiKey());
  const [sdkModalOpen, setSdkModalOpen] = useState(false);

  // GPS tracking & Location
  const [trackingLocation, setTrackingLocation] = useState(false);
  const [gpsBusy, setGpsBusy] = useState(false);
  const [gpsFailureReason, setGpsFailureReason] = useState<GpsFailureReason | null>(null);
  const [gpsFallbackModalOpen, setGpsFallbackModalOpen] = useState(false);
  const [manualLocationMode, setManualLocationMode] = useState(false);
  const [userLocation, setUserLocation] = useState<GeoPoint | null>(null);
  const [gpsAccuracyM, setGpsAccuracyM] = useState<number | null>(null);

  // Measure distance tool
  const [measureMode, setMeasureMode] = useState(false);
  const [measurePoints, setMeasurePoints] = useState<GeoPoint[]>([]);

  // Emergency pin reporting mode
  const [emergencyMode, setEmergencyMode] = useState(false);
  const [emergencyPin, setEmergencyPin] = useState<GeoPoint | null>(null);
  // Set only when the pin was dropped at a GPS fix; a hand-placed pin has no measured accuracy.
  const [emergencyPinFix, setEmergencyPinFix] = useState<LocationFix | null>(null);
  const [submittingEmergency, setSubmittingEmergency] = useState(false);

  // Nearest working hydrant to a fire
  const [hydrantMode, setHydrantMode] = useState(findHydrant);
  const [firePoint, setFirePoint] = useState<GeoPoint | null>(null);

  // Road directions to a registered object
  const [pathfindingOpen, setPathfindingOpen] = useState(false);
  const [routeOrigin, setRouteOrigin] = useState<GeoPoint | null>(null);
  const [routeDestination, setRouteDestination] = useState<GisRegistryItem | null>(null);
  const [directions, setDirections] = useState<RoadDirections | null>(null);
  const [directionsError, setDirectionsError] = useState<string | null>(null);
  const [showRouteOnMap, setShowRouteOnMap] = useState(false);

  // Offline Download Area Sheet
  const [downloadOpen, setDownloadOpen] = useState(false);
  const [downloadMode, setDownloadMode] = useState<DownloadAreaMode>('CURRENT_VIEW');
  const [downloadRegionId, setDownloadRegionId] = useState<string | null>(regions[0]?.id ?? null);
  const [downloadPreset, setDownloadPreset] = useState<TileDetailPreset>(TILE_DETAIL_PRESETS[0]);

  useEffect(() => {
    if (!trackingLocation || typeof navigator === 'undefined' || !navigator.geolocation) return;
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        setUserLocation({ lat: pos.coords.latitude, lon: pos.coords.longitude });
        setGpsAccuracyM(pos.coords.accuracy || 12);
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 10000 }
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, [trackingLocation]);

  const sheetFilteredMarkers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return mapMarkers.filter((m) => {
      if (regionFilterId !== 'ALL' && m.regionId !== regionFilterId) return false;
      if (categoryFilterId !== 'ALL' && m.categoryId !== categoryFilterId) return false;
      if (statusFilter !== 'ALL' && m.operationalStatus !== statusFilter) return false;
      if (
        q &&
        !m.name.toLowerCase().includes(q) &&
        !m.code.toLowerCase().includes(q) &&
        !m.categoryName.toLowerCase().includes(q) &&
        !m.regionName.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [mapMarkers, regionFilterId, categoryFilterId, statusFilter, searchQuery]);

  const groupCounts = useMemo<Record<RegistryCategoryGroup, number>>(() => {
    const counts: Record<RegistryCategoryGroup, number> = {
      INFRASTRUCTURE: 0,
      HAZARDS: 0,
      EQUIPMENT: 0,
    };
    sheetFilteredMarkers.forEach((m) => {
      counts[m.categoryGroup] = (counts[m.categoryGroup] ?? 0) + 1;
    });
    return counts;
  }, [sheetFilteredMarkers]);

  const filteredMarkers = useMemo(
    () => sheetFilteredMarkers.filter((m) => visibleGroups.has(m.categoryGroup)),
    [sheetFilteredMarkers, visibleGroups]
  );

  const queuedEmergencyCount = useMemo(
    () =>
      syncQueue.filter(
        (op) => op.status === 'pending' && op.entityType === 'emergency_incident'
      ).length,
    [syncQueue]
  );

  const routeStart = routeOrigin ?? userLocation;
  // Opening the sheet of a drawn route, or drawing the route of an open sheet, must not ask again.
  const wantsDirections = pathfindingOpen || showRouteOnMap;
  useEffect(() => {
    setDirections(null);
    setDirectionsError(null);
    if (!wantsDirections) return;
    if (!routeStart || !routeDestination) return;
    if (state.isEffectiveOffline) {
      setDirectionsError(L10n.text(locale, 'directionsNeedNetworkMsg'));
      return;
    }
    let current = true;
    loadDirections(routeStart, routeDestination.markerCoordinate)
      .then((result) => current && setDirections(result))
      .catch((error: unknown) => current && setDirectionsError(apiErrorText(locale, error)));
    return () => {
      current = false;
    };
  }, [locale, routeStart, routeDestination, state.isEffectiveOffline, wantsDirections]);

  const activeRoutePoints = useMemo(
    () => (showRouteOnMap && directions ? directions.points : []),
    [showRouteOnMap, directions]
  );

  const routeHazards = useMemo(
    () =>
      directions && routeDestination
        ? hazardsAlong(directions.points, mapMarkers, routeDestination.id)
        : [],
    [directions, mapMarkers, routeDestination]
  );

  const measureDistanceTotal = useMemo(() => {
    let total = 0;
    for (let i = 1; i < measurePoints.length; i++) {
      total += GeoUtils.distanceMeters(measurePoints[i - 1], measurePoints[i]);
    }
    return total;
  }, [measurePoints]);

  const previewBounds = useMemo(() => {
    if (downloadMode === 'REGION') {
      const reg = regions.find((r) => r.id === downloadRegionId) ?? regions[0];
      if (reg) return OfflineTileEstimator.boundsForRegion(reg);
    }
    return OfflineTileEstimator.boundsForViewport(viewport);
  }, [downloadMode, downloadRegionId, regions, viewport]);

  const savedAreaBounds = useMemo(
    () => savedOfflineAreas.map((a) => a.bounds),
    [savedOfflineAreas]
  );

  const hasCachedOfflineAreas = useMemo(
    () => savedOfflineAreas.some((a) => a.isComplete),
    [savedOfflineAreas]
  );

  const hasActiveSheetFilters =
    regionFilterId !== 'ALL' ||
    categoryFilterId !== 'ALL' ||
    statusFilter !== 'ALL' ||
    baseMapType !== 'standard' ||
    activeDetails.size > 0;

  const handleToggleDetailLayer = (layer: MapDetailLayer) => {
    setActiveDetails((prev) => {
      const next = new Set(prev);
      if (next.has(layer)) {
        next.delete(layer);
        if (layer === 'relief' && baseMapType === 'terrain') {
          setBaseMapType('standard');
        }
      } else {
        next.add(layer);
        if (layer === 'relief' && baseMapType === 'standard') {
          setBaseMapType('terrain');
        }
        if (layer === 'streetView') {
          showMessage(L10n.text(locale, 'streetViewCoverageHint'));
        }
      }
      return next;
    });
  };

  const handleToggleGroup = (group: RegistryCategoryGroup) => {
    setVisibleGroups((prev) => {
      const next = new Set(prev);
      if (next.has(group)) {
        if (next.size > 1) next.delete(group);
      } else {
        next.add(group);
      }
      return next;
    });
  };

  const applyManualLocation = (pt: GeoPoint, zoomLevel = 13) => {
    setUserLocation(pt);
    setGpsAccuracyM(null);
    setRouteOrigin(pt);
    setManualLocationMode(false);
    setGpsFallbackModalOpen(false);
    setViewport((vp) => ({
      centerLat: pt.lat,
      centerLon: pt.lon,
      zoom: Math.max(vp.zoom, googleZoomToCanvasZoom(zoomLevel)),
    }));
    showMessage(
      L10n.pick(
        locale,
        'Joylashuv belgilandi.',
        'Местоположение установлено.',
        'Location set.'
      )
    );
  };

  const handleCaptureGps = async (centerMap: boolean, openFallbackOnError = true) => {
    setGpsBusy(true);
    const result = await requestBrowserLocation();
    setGpsBusy(false);
    if (!result.ok) {
      setGpsFailureReason(result.reason);
      showMessage(getGpsErrorMessage(result.reason, locale));
      if (openFallbackOnError) setGpsFallbackModalOpen(true);
      return null;
    }
    const { fix } = result;
    setGpsFailureReason(null);
    setUserLocation(fix.point);
    setGpsAccuracyM(fix.accuracyMeters);
    if (!routeOrigin) setRouteOrigin(fix.point);
    if (centerMap) {
      const targetGoogleZoom =
        fix.accuracyMeters <= 300 ? 15 : fix.accuracyMeters <= 2000 ? 13 : 11;
      setViewport((vp) => ({
        centerLat: fix.point.lat,
        centerLon: fix.point.lon,
        zoom: Math.max(vp.zoom, googleZoomToCanvasZoom(targetGoogleZoom)),
      }));
    }
    return fix;
  };

  const handleToggleTracking = async () => {
    if (trackingLocation) {
      setTrackingLocation(false);
      showMessage(L10n.text(locale, 'gpsTrackingStopped'));
      return;
    }
    if (!(await handleCaptureGps(true))) return;
    setTrackingLocation(true);
    showMessage(L10n.text(locale, 'gpsTrackingActive'));
  };

  const handleOpenPathfindingForMarker = async (marker: GisRegistryItem) => {
    setSelectedMarker(null);
    setRouteDestination(marker);
    if (!userLocation) {
      const fix = await handleCaptureGps(false);
      if (fix) setRouteOrigin(fix.point);
    } else {
      setRouteOrigin(userLocation);
    }
    setShowRouteOnMap(true);
    setPathfindingOpen(true);
  };

  const openHydrantSearch = (fire: GeoPoint | null) => {
    setSelectedMarker(null);
    setEmergencyMode(false);
    setEmergencyPin(null);
    setMeasureMode(false);
    setMeasurePoints([]);
    setPathfindingOpen(false);
    setShowRouteOnMap(false);
    setHydrantMode(true);
    setFirePoint(fire);
  };

  const closeHydrantSearch = () => {
    if (!hydrantMode) return;
    setHydrantMode(false);
    setFirePoint(null);
    setShowRouteOnMap(false);
  };

  const handleHydrantChosen = useCallback((fire: GeoPoint, hydrant: GisRegistryItem) => {
    setRouteOrigin(fire);
    setRouteDestination(hydrant);
    setShowRouteOnMap(true);
    setViewport(viewportAbovePanel(fire, hydrant.markerCoordinate));
  }, []);

  const handleJumpToArea = (area: OfflineAreaRecord) => {
    const center = boundsCenter(area.bounds);
    const mlZoom = Math.max(5, Math.min(15, (area.minZoom + area.maxZoom) / 2));
    const canvasZoom = googleZoomToCanvasZoom(mlZoom);
    setViewport({ centerLat: center.lat, centerLon: center.lon, zoom: canvasZoom });
    setDownloadOpen(false);
  };

  return (
    <div className="relative w-full h-full flex-1 overflow-hidden">
      <GisMapViewport
        locale={locale}
        markers={filteredMarkers}
        regions={regions}
        darkTheme={state.darkTheme}
        offlineMode={state.isEffectiveOffline}
        baseMapType={baseMapType}
        activeDetails={activeDetails}
        exclusiveMapTap={measureMode || emergencyMode || manualLocationMode || (hydrantMode && !firePoint)}
        viewport={viewport}
        onViewportChange={setViewport}
        measurePoints={measurePoints}
        userLocation={userLocation}
        emergencyPin={emergencyPin ?? firePoint}
        emergencyModeActive={emergencyMode}
        activeRoutePoints={activeRoutePoints}
        activeRouteWarning={routeHazards.length > 0}
        downloadPreviewBounds={downloadOpen ? previewBounds : null}
        savedAreaBounds={savedAreaBounds}
        hasCachedOfflineAreas={hasCachedOfflineAreas}
        isTrackingLocation={trackingLocation}
        onUserGestureStoppedTracking={() => setTrackingLocation(false)}
        selectedMarkerId={selectedMarker?.id ?? null}
        onMarkerTap={(m) => {
          setSelectedMarker(m);
          setClusterModal(null);
        }}
        onClusterTap={(cl) => {
          if (cl.items.length === 1) {
            setSelectedMarker(cl.items[0]);
          } else {
            setClusterModal(cl);
          }
        }}
        onMapTap={
          manualLocationMode
            ? (pt) => applyManualLocation(pt, 14)
            : measureMode
            ? (pt) => setMeasurePoints((prev) => [...prev, pt])
            : emergencyMode
            ? (pt) => setEmergencyPin(pt)
            : hydrantMode && !firePoint
            ? setFirePoint
            : () => setSelectedMarker(null)
        }
        onMapLongPress={(pt) => {
          closeHydrantSearch();
          setEmergencyMode(true);
          setEmergencyPin(pt);
        }}
        onTransitStopTap={(name, kind) =>
          showMessage(`${L10n.text(locale, kind === 'rail' ? 'railStation' : 'busHub')}: ${name}`)
        }
        onStreetViewTap={setStreetViewPoint}
        onSdkBadgeClick={() => setSdkModalOpen(true)}
      />

      {/* Top Search & Group Chips Overlay */}
      <MapSearchOverlay
        locale={locale}
        searchQuery={searchQuery}
        onSearchQueryChange={setSearchQuery}
        visibleGroups={visibleGroups}
        groupCounts={groupCounts}
        onToggleGroup={handleToggleGroup}
        onShowAllGroups={() => setVisibleGroups(new Set(ALL_GROUPS))}
        hasActiveSheetFilters={hasActiveSheetFilters}
        onOpenFiltersSheet={() => setLayersModalOpen(true)}
      />

      {/* Emergency Mode Instructions Banner */}
      {emergencyMode && !emergencyPin && (
        <div
          data-testid="emergency_mode_banner"
          className="absolute top-[146px] left-3 right-16 z-10 max-w-xl rounded-2xl bg-[var(--error-container)]/95 border border-[var(--error)] p-3 shadow-lg space-y-2"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 text-[var(--on-error-container)]">
              <AlertTriangle className="w-4 h-4 text-[var(--error)] shrink-0" />
              <span className="text-xs font-black tracking-wide">
                {L10n.text(locale, 'emergencyModeActive')}
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setEmergencyMode(false);
                setEmergencyPin(null);
              }}
              className="p-0.5 text-[var(--on-error-container)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <p className="text-xs text-[var(--on-error-container)]">
            {L10n.text(locale, 'emergencyLongPressHint')}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={async () => {
                const fix = await handleCaptureGps(true);
                if (!fix) return;
                setEmergencyPin(fix.point);
                setEmergencyPinFix(fix);
              }}
              data-testid="emergency_pin_gps_button"
              className="px-3 py-1.5 rounded-xl bg-[var(--error)] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <MapPin className="w-3.5 h-3.5" />
              <span>{L10n.text(locale, 'emergencyDropAtMyGps')}</span>
            </button>
            <button
              type="button"
              onClick={() => triggerPhoneCall('112', showMessage)}
              className="px-3 py-1.5 rounded-xl bg-[var(--surface)] border border-[var(--error)] text-[var(--error)] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Phone className="w-3.5 h-3.5" />
              <span>112</span>
            </button>
          </div>
        </div>
      )}

      {hydrantMode && (
        <NearestHydrantPanel
          locale={locale}
          fire={firePoint}
          markers={mapMarkers}
          objects={allObjects}
          offline={state.isEffectiveOffline}
          routeError={directionsError}
          onUseGps={() => void handleCaptureGps(true).then((fix) => fix && setFirePoint(fix.point))}
          onChangeFire={() => openHydrantSearch(null)}
          onChoose={handleHydrantChosen}
          onClose={closeHydrantSearch}
        />
      )}

      {/* Right-side compact floating controls toolbar */}
      <div className="absolute right-3 top-[40%] -translate-y-1/2 z-10 flex flex-col gap-1.5 rounded-2xl bg-[var(--surface)]/92 border border-[var(--outline)]/50 p-1.5 shadow-xl backdrop-blur-sm">
        <button
          type="button"
          onClick={() => setLayersStripOpen((v) => !v)}
          title={L10n.text(locale, 'openMapLayersStrip')}
          data-testid="map_layers_strip_toggle_button"
          className={`w-10 h-10 rounded-xl flex items-center justify-center cursor-pointer transition-colors ${
            layersStripOpen
              ? 'bg-[var(--primary-container)] text-[var(--on-primary-container)]'
              : 'hover:bg-[var(--surface-elevated)] text-[var(--ink)]'
          }`}
        >
          <Layers className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => setBaseMapType((prev) => (prev === 'satellite' ? 'standard' : 'satellite'))}
          title={L10n.text(locale, baseMapType === 'satellite' ? 'baseMapStandard' : 'baseMapSatellite')}
          aria-label={L10n.text(locale, baseMapType === 'satellite' ? 'baseMapStandard' : 'baseMapSatellite')}
          data-testid="map_quick_basemap_toggle"
          className={`w-10 h-10 rounded-xl flex items-center justify-center cursor-pointer transition-colors ${
            baseMapType === 'satellite'
              ? 'bg-[var(--primary-container)] text-[var(--on-primary-container)]'
              : 'hover:bg-[var(--surface-elevated)] text-[var(--ink)]'
          }`}
        >
          {baseMapType === 'satellite' ? <Globe className="w-4 h-4" /> : <Satellite className="w-4 h-4" />}
        </button>

        <button
          type="button"
          onClick={() => {
            closeHydrantSearch();
            setEmergencyMode((v) => !v);
            if (emergencyMode) setEmergencyPin(null);
          }}
          title={L10n.text(locale, 'emergencyMode')}
          data-testid="map_emergency_mode_button"
          className={`w-10 h-10 rounded-xl flex items-center justify-center cursor-pointer transition-colors ${
            emergencyMode
              ? 'bg-[var(--error)] text-white'
              : 'hover:bg-[var(--surface-elevated)] text-[var(--error)]'
          }`}
        >
          <AlertTriangle className="w-4 h-4" />
        </button>

        <div className="h-px bg-[var(--outline)]/35 mx-1" />

        <button
          type="button"
          onClick={() => setViewport((vp) => ({ ...vp, zoom: Math.min(256, vp.zoom * 1.65) }))}
          aria-label="Zoom in"
          data-testid="map_zoom_in_button"
          className="w-10 h-10 rounded-xl flex items-center justify-center hover:bg-[var(--surface-elevated)] text-[var(--ink)] cursor-pointer"
        >
          <Plus className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => setViewport((vp) => ({ ...vp, zoom: Math.max(0.5, vp.zoom / 1.65) }))}
          aria-label="Zoom out"
          data-testid="map_zoom_out_button"
          className="w-10 h-10 rounded-xl flex items-center justify-center hover:bg-[var(--surface-elevated)] text-[var(--ink)] cursor-pointer"
        >
          <Minus className="w-4 h-4" />
        </button>

        <div className="h-px bg-[var(--outline)]/35 mx-1" />

        <button
          type="button"
          disabled={gpsBusy}
          onClick={() => void handleToggleTracking()}
          title={L10n.text(locale, 'gps')}
          data-testid="map_gps_button"
          className={`w-10 h-10 rounded-xl flex items-center justify-center cursor-pointer disabled:opacity-60 ${
            trackingLocation
              ? 'bg-[var(--primary)] text-[var(--on-primary)]'
              : 'hover:bg-[var(--surface-elevated)] text-[var(--ink)]'
          }`}
        >
          {gpsBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <LocateFixed className="w-4 h-4" />}
        </button>

        <button
          type="button"
          onClick={async () => {
            if (!routeOrigin) {
              const fix = await handleCaptureGps(false);
              if (fix) setRouteOrigin(fix.point);
            }
            if (!routeDestination && filteredMarkers.length > 0) {
              setRouteDestination(filteredMarkers[0]);
            }
            setPathfindingOpen(true);
          }}
          title={L10n.text(locale, 'pathfindingTitle')}
          data-testid="map_pathfinding_button"
          className={`w-10 h-10 rounded-xl flex items-center justify-center cursor-pointer ${
            showRouteOnMap
              ? 'bg-[var(--primary-container)] text-[var(--on-primary-container)]'
              : 'hover:bg-[var(--surface-elevated)] text-[var(--ink)]'
          }`}
        >
          <Route className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => {
            closeHydrantSearch();
            setMeasureMode((m) => !m);
            if (measureMode) setMeasurePoints([]);
          }}
          title={L10n.text(locale, 'measure')}
          data-testid="map_measure_button"
          className={`w-10 h-10 rounded-xl flex items-center justify-center cursor-pointer ${
            measureMode
              ? 'bg-[var(--tertiary)] text-white'
              : 'hover:bg-[var(--surface-elevated)] text-[var(--ink)]'
          }`}
        >
          <Ruler className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => setDownloadOpen(true)}
          title={L10n.text(locale, 'downloadArea')}
          data-testid="map_download_area_button"
          className="w-10 h-10 rounded-xl flex items-center justify-center hover:bg-[var(--surface-elevated)] text-[var(--ink)] cursor-pointer"
        >
          <CloudDownload className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => setViewport(DEFAULT_VIEWPORT)}
          title="Reset view"
          data-testid="map_reset_viewport_button"
          className="w-10 h-10 rounded-xl flex items-center justify-center hover:bg-[var(--surface-elevated)] text-[var(--ink-muted)] cursor-pointer"
        >
          <RotateCcw className="w-4 h-4" />
        </button>
      </div>

      {/* Floating Map Details Strip (Relyef, Tirbandlik, Jamoat transporti, Velosiped, Yana) */}
      {layersStripOpen && !hydrantMode && (
        <div className="absolute bottom-[126px] left-3.5 z-10 max-w-[calc(100%-5rem)]">
          <MapLayersStrip
            locale={locale}
            baseMapType={baseMapType}
            activeDetails={activeDetails}
            hasTraffic={hasGoogleMap}
            onToggleDetail={handleToggleDetailLayer}
            onOpenMore={() => setLayersModalOpen(true)}
          />
        </div>
      )}

      {/* Active Traffic Legend Pill when Traffic layer is enabled */}
      {hasGoogleMap && activeDetails.has('traffic') && (
          <div
            data-testid="map_traffic_legend"
            className="hidden xl:inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-xl bg-[var(--surface)]/95 border border-[var(--outline)]/45 shadow-lg text-[11px] font-bold text-[var(--ink)] absolute bottom-3.5 left-1/2 -translate-x-1/2 z-10"
          >
            <span>
              {L10n.text(locale, 'liveTrafficLabel')}
            </span>
            <span className="h-3 w-px bg-[var(--outline)]/45" />
            <span className="text-[10px] text-[var(--ink-muted)] font-semibold">
              {L10n.text(locale, 'trafficFast')}
            </span>
            <span className="inline-flex items-center gap-0.5">
              <span className="w-3 h-2 rounded-xs bg-[#10B981]" />
              <span className="w-3 h-2 rounded-xs bg-[#F59E0B]" />
              <span className="w-3 h-2 rounded-xs bg-[#EF4444]" />
              <span className="w-3 h-2 rounded-xs bg-[#991B1B]" />
            </span>
            <span className="text-[10px] text-[var(--ink-muted)] font-semibold">
              {L10n.text(locale, 'trafficSlow')}
            </span>
          </div>
      )}

      {/* Bottom-left stacked HUD badges */}
      <div className={`${hydrantMode ? 'hidden' : 'flex'} absolute bottom-3.5 left-3.5 z-10 flex-col gap-2 items-start max-w-[calc(100%-9.5rem)]`}>
        {showRouteOnMap && directions && (
          <button
            type="button"
            onClick={() => setPathfindingOpen(true)}
            data-testid="map_active_route_hud"
            className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-[var(--primary-container)] text-[var(--on-primary-container)] border border-[var(--primary)]/50 shadow-lg text-xs font-extrabold cursor-pointer"
          >
            <Navigation className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">
              {formatDistanceMeters(directions.distanceM)} ·{' '}
              {Math.max(1, Math.round(directions.durationS / 60))} {L10n.text(locale, 'etaMinutes')}
            </span>
          </button>
        )}

        {queuedEmergencyCount > 0 && (
          <button
            type="button"
            onClick={() => onNavigate({ name: 'sync' })}
            data-testid="map_queued_emergency_hud"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--tertiary-container)] text-[var(--on-tertiary-container)] border border-[var(--tertiary)] shadow-md text-xs font-extrabold cursor-pointer"
          >
            <CloudUpload className="w-3.5 h-3.5" />
            <span>
              {L10n.text(locale, 'queuedReportsBadge')}: {queuedEmergencyCount}
            </span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setMarkersListOpen(true)}
          data-testid="map_marker_count_hud"
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[var(--surface)]/95 border border-[var(--outline)]/55 shadow-lg text-xs font-extrabold text-[var(--ink)] cursor-pointer hover:bg-[var(--surface)]"
        >
          {measureMode ? (
            <>
              <Ruler className="w-3.5 h-3.5 text-[var(--tertiary)]" />
              <span className="font-mono tabular-nums">
                {L10n.text(locale, 'measure')}: {formatDistanceMeters(measureDistanceTotal)} ({measurePoints.length})
              </span>
            </>
          ) : (
            <>
              <Layers className="w-3.5 h-3.5 text-[var(--primary)]" />
              <span className="tabular-nums">
                {filteredMarkers.length} {L10n.text(locale, 'markerCount')}
              </span>
            </>
          )}
        </button>
      </div>

      {!hydrantMode && (
        <button
          type="button"
          onClick={() => openHydrantSearch(null)}
          data-testid="map_nearest_hydrant_button"
          className="absolute bottom-[70px] right-3.5 z-10 h-12 px-4 rounded-2xl bg-red-600 text-white font-extrabold text-xs inline-flex items-center gap-2 shadow-xl hover:opacity-95 cursor-pointer"
        >
          <Flame className="w-4 h-4" />
          <span>{L10n.text(locale, 'nearestHydrant')}</span>
        </button>
      )}

      {/* Bottom-right Add Registry Item FAB */}
      <button
        type="button"
        onClick={() => {
          if (state.isEmployee) {
            onNavigate({ name: 'objectForm', objectId: null });
          } else {
            showMessage(L10n.text(locale, 'employeeRequiredForAdd'));
            onNavigate({ name: 'auth' });
          }
        }}
        data-testid="map_add_fab"
        title={L10n.text(locale, 'addRegistryItem')}
        className="absolute bottom-3.5 right-3.5 z-10 h-12 px-4 rounded-2xl bg-[var(--primary)] text-[var(--on-primary)] font-extrabold text-xs inline-flex items-center gap-2 shadow-xl hover:opacity-95 cursor-pointer"
      >
        <Plus className="w-4 h-4" />
        <span className="hidden sm:inline">{L10n.text(locale, 'addRegistryItem')}</span>
      </button>

      {/* Modals */}
      <RegistryMarkerDetailSheet
        marker={selectedMarker}
        object={selectedMarker ? getObjectById(selectedMarker.id) : null}
        locale={locale}
        isEmployee={state.isEmployee}
        canEdit={canAccountEditObjects(state.account)}
        onDismiss={() => setSelectedMarker(null)}
        onCenterOnMarker={(m) => {
          setViewport({
            centerLat: m.markerCoordinate.lat,
            centerLon: m.markerCoordinate.lon,
            zoom: Math.max(viewport.zoom, googleZoomToCanvasZoom(16)),
          });
          setSelectedMarker(null);
        }}
        onFindRoute={(m) => void handleOpenPathfindingForMarker(m)}
        onFindHydrant={(m) => openHydrantSearch(m.markerCoordinate)}
        onOpenPassport={(id) => {
          setSelectedMarker(null);
          onNavigate({ name: 'passport', objectId: id });
        }}
        onEdit={(id) => onNavigate({ name: 'objectForm', objectId: id, atLocation: true })}
        onNotify={showMessage}
      />

      {emergencyPin && (
        <EmergencyReportSheet
          locale={locale}
          pinLocation={emergencyPin}
          currentUserLocation={userLocation}
          currentAccuracyM={gpsAccuracyM}
          regions={regions}
          submitting={submittingEmergency}
          isOffline={state.isEffectiveOffline}
          onSignIn={state.account ? null : () => onNavigate({ name: 'auth' })}
          onRequestCaptureGps={() => void handleCaptureGps(false)}
          onClearPin={() => setEmergencyPin(null)}
          onSubmitIncident={(catId, title, notes, regId) => {
            setSubmittingEmergency(true);
            const accuracyM =
              emergencyPinFix?.point === emergencyPin ? emergencyPinFix.accuracyMeters : null;
            const point = (p: GeoPoint) => `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`;
            const description = [
              `${title}: ${notes.trim() || point(emergencyPin)}`,
              accuracyM === null ? null : `±${Math.round(accuracyM)} m`,
              userLocation ? `GPS: ${point(userLocation)}` : null,
            ]
              .filter(Boolean)
              .join(' | ');
            void submitReport({
              category: emergencyCategory(catId),
              description,
              regionId: regId,
              location: emergencyPin,
              photos: [],
            }).then((res) => {
              setSubmittingEmergency(false);
              if (!res) return;
              setEmergencyPin(null);
              setEmergencyMode(false);
              showMessage(
                res.status === 'queued'
                  ? L10n.text(locale, 'emergencyQueuedMsg')
                  : `${reportNumber(res.reportId)} · ${L10n.text(locale, 'emergencySubmittedMsg')}`
              );
            });
          }}
        />
      )}

      {pathfindingOpen && (
        <PathfindingSheet
          locale={locale}
          originLocation={routeOrigin ?? userLocation}
          destinationMarker={routeDestination}
          availableMarkers={filteredMarkers}
          directions={directions}
          hazards={routeHazards}
          loading={Boolean(routeStart && routeDestination && !directions && !directionsError)}
          error={directionsError}
          onSelectDestination={(m) => setRouteDestination(m)}
          onRequestGpsFix={() => {
            void handleCaptureGps(false).then((fix) => {
              if (fix) setRouteOrigin(fix.point);
            });
          }}
          onClearRoute={() => {
            setShowRouteOnMap(false);
            setPathfindingOpen(false);
          }}
          onShowOnMap={() => {
            setShowRouteOnMap(true);
            setPathfindingOpen(false);
            if (directions?.points[0]) {
              const p0 = directions.points[0];
              setViewport({
                centerLat: p0.lat,
                centerLon: p0.lon,
                zoom: googleZoomToCanvasZoom(13.5),
              });
            }
          }}
          onDismiss={() => setPathfindingOpen(false)}
        />
      )}

      {downloadOpen && (
        <DownloadAreaSheet
          locale={locale}
          regions={regions}
          currentViewport={viewport}
          savedAreas={savedOfflineAreas}
          selectedAreaMode={downloadMode}
          selectedRegionId={downloadRegionId}
          selectedPreset={downloadPreset}
          previewBounds={previewBounds}
          onSelectMode={setDownloadMode}
          onSelectRegion={setDownloadRegionId}
          onSelectPreset={setDownloadPreset}
          onStartDownload={(areaName) => {
            startOfflineAreaDownload({
              name: areaName,
              bounds: previewBounds,
              minZoom: downloadPreset.minZoom,
              maxZoom: downloadPreset.maxZoom,
            });
          }}
          onTogglePauseResume={toggleOfflineAreaPauseResume}
          onJumpToArea={handleJumpToArea}
          onDeleteArea={(id) =>
            deleteOfflineArea(id, () => showMessage(L10n.text(locale, 'downloadDeletedMsg')))
          }
          onDismiss={() => setDownloadOpen(false)}
        />
      )}

      {/* Cluster / All Markers Modal */}
      <ModalSheet
        open={Boolean(clusterModal) || markersListOpen}
        onClose={() => {
          setClusterModal(null);
          setMarkersListOpen(false);
        }}
        title={
          clusterModal
            ? `${L10n.text(locale, 'clusterObjects')} (${clusterModal.items.length})`
            : `${L10n.text(locale, 'markersList')} (${filteredMarkers.length})`
        }
      >
        <div className="space-y-2.5">
          {(clusterModal ? clusterModal.items : filteredMarkers).map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => {
                setClusterModal(null);
                setMarkersListOpen(false);
                setSelectedMarker(m);
              }}
              className="w-full p-3 rounded-2xl bg-[var(--surface-elevated)]/55 border border-[var(--outline)]/45 flex items-center gap-3 text-left hover:bg-[var(--surface-elevated)] cursor-pointer"
            >
              <div className="w-9 h-9 rounded-xl bg-[var(--primary-container)] text-[var(--on-primary-container)] flex items-center justify-center shrink-0">
                <CategoryIcon categoryId={m.categoryId} className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-extrabold text-[var(--primary)]">{m.code}</p>
                <p className="text-sm font-bold text-[var(--ink)] truncate">{m.name}</p>
                <p className="text-[11px] text-[var(--ink-muted)] truncate">
                  {m.categoryName} · {m.regionName}
                </p>
              </div>
              <StatusPill value={m.operationalStatus} locale={locale} />
            </button>
          ))}
        </div>
      </ModalSheet>

      {/* Layers, Map Type & Registry Filters Modal ("Yana") */}
      <ModalSheet
        open={layersModalOpen}
        onClose={() => setLayersModalOpen(false)}
        title={L10n.text(locale, 'layers')}
      >
        <div className="space-y-4">
          {/* Map Type Selector */}
          <div>
            <p className="text-xs font-bold text-[var(--ink-muted)] mb-2">
              {L10n.text(locale, 'mapTypeSection')}
            </p>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  {
                    type: 'standard' as BaseMapType,
                    label: L10n.text(locale, 'baseMapStandard'),
                    icon: <Globe className="w-5 h-5" />,
                  },
                  {
                    type: 'satellite' as BaseMapType,
                    label: L10n.text(locale, 'baseMapSatellite'),
                    icon: <Satellite className="w-5 h-5" />,
                  },
                  {
                    type: 'terrain' as BaseMapType,
                    label: L10n.text(locale, 'baseMapTerrain'),
                    icon: <Layers className="w-5 h-5" />,
                  },
                ]
              ).map((opt) => {
                const selected = baseMapType === opt.type;
                return (
                  <button
                    key={opt.type}
                    type="button"
                    onClick={() => setBaseMapType(opt.type)}
                    data-testid={`base_map_option_${opt.type}`}
                    className={`p-2.5 rounded-2xl border flex flex-col items-center gap-1.5 text-center cursor-pointer transition-all ${
                      selected
                        ? 'bg-[var(--primary-container)] border-[var(--primary)] text-[var(--on-primary-container)]'
                        : 'bg-[var(--surface-elevated)]/45 border-[var(--outline)]/40 text-[var(--ink)]'
                    }`}
                  >
                    {opt.icon}
                    <span className="text-[11px] font-bold leading-tight">{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Map Details Grid */}
          <div>
            <p className="text-xs font-bold text-[var(--ink-muted)] mb-2">
              {L10n.text(locale, 'mapDetailsSection')}
            </p>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { id: 'relief' as MapDetailLayer, key: 'layerRelief' },
                  { id: 'traffic' as MapDetailLayer, key: 'layerTraffic' },
                  { id: 'transit' as MapDetailLayer, key: 'layerTransit' },
                  { id: 'cycling' as MapDetailLayer, key: 'layerCycling' },
                  { id: 'streetView' as MapDetailLayer, key: 'layerStreetView' },
                ]
              )
                .filter((det) => hasGoogleMap || !['traffic', 'streetView'].includes(det.id))
                .map((det) => {
                const active = activeDetails.has(det.id);
                return (
                  <button
                    key={det.id}
                    type="button"
                    onClick={() => handleToggleDetailLayer(det.id)}
                    data-testid={`detail_layer_toggle_${det.id}`}
                    className={`px-3 py-2.5 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 cursor-pointer ${
                      active
                        ? 'bg-[var(--primary-container)] border-[var(--primary)] text-[var(--on-primary-container)]'
                        : 'bg-[var(--surface-elevated)]/45 border-[var(--outline)]/40 text-[var(--ink)]'
                    }`}
                  >
                    <span className="truncate">{L10n.text(locale, det.key)}</span>
                    {det.id === 'transit' && <TrainFront className="w-3.5 h-3.5 shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="h-px bg-[var(--outline)]/35" />

          <p className="text-xs font-bold text-[var(--ink-muted)]">
            {L10n.text(locale, 'registryFiltersSection')}
          </p>

          <div>
            <label className="block text-xs font-semibold text-[var(--ink-muted)] mb-1">
              {L10n.text(locale, 'region')}
            </label>
            <select
              value={regionFilterId}
              onChange={(e) => setRegionFilterId(e.target.value)}
              className="w-full h-11 rounded-xl border border-[var(--outline)] bg-[var(--bg)] px-3 text-sm text-[var(--ink)]"
            >
              <option value="ALL">{L10n.text(locale, 'all')}</option>
              {regions.map((r) => (
                <option key={r.id} value={r.id}>
                  {localizedRegionName(r, locale)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[var(--ink-muted)] mb-1">
              {L10n.text(locale, 'category')}
            </label>
            <select
              value={categoryFilterId}
              onChange={(e) => setCategoryFilterId(e.target.value)}
              className="w-full h-11 rounded-xl border border-[var(--outline)] bg-[var(--bg)] px-3 text-sm text-[var(--ink)]"
            >
              <option value="ALL">{L10n.text(locale, 'all')}</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {localizedCategoryName(c, locale)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[var(--ink-muted)] mb-1">
              {L10n.text(locale, 'status')}
            </label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-full h-11 rounded-xl border border-[var(--outline)] bg-[var(--bg)] px-3 text-sm text-[var(--ink)]"
            >
              <option value="ALL">{L10n.text(locale, 'all')}</option>
              {['working', 'faulty', 'under_maintenance', 'temporarily_unavailable', 'unknown'].map(
                (st) => (
                  <option key={st} value={st}>
                    {L10n.text(locale, st)}
                  </option>
                )
              )}
            </select>
          </div>

          <div className="flex gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => {
                setBaseMapType('standard');
                setActiveDetails(new Set());
                setRegionFilterId('ALL');
                setCategoryFilterId('ALL');
                setStatusFilter('ALL');
              }}
              className="flex-1 h-11 rounded-xl border border-[var(--outline)] text-xs font-bold text-[var(--ink)] cursor-pointer"
            >
              {L10n.text(locale, 'cancel')}
            </button>
            <button
              type="button"
              onClick={() => setLayersModalOpen(false)}
              className="flex-1 h-11 rounded-xl bg-[var(--primary)] text-[var(--on-primary)] text-xs font-bold cursor-pointer"
            >
              {L10n.text(locale, 'continue')}
            </button>
          </div>
        </div>
      </ModalSheet>

      {/* Interactive 360 Street View Panorama Modal */}
      <StreetViewModal
        point={hasGoogleMap ? streetViewPoint : null}
        locale={locale}
        markers={filteredMarkers}
        onCenterOnPoint={(pt) => {
          setViewport((vp) => ({
            centerLat: pt.lat,
            centerLon: pt.lon,
            zoom: Math.max(vp.zoom, googleZoomToCanvasZoom(16)),
          }));
        }}
        onPinEmergencyHere={(pt) => {
          setEmergencyMode(true);
          setEmergencyPin(pt);
        }}
        onSelectMarker={(m) => setSelectedMarker(m)}
        onClose={() => setStreetViewPoint(null)}
      />

      {/* SDK / Map Engine Info Modal */}
      <ModalSheet
        open={sdkModalOpen}
        onClose={() => setSdkModalOpen(false)}
        title={L10n.text(locale, 'gisSdkStatusTitle')}
      >
        <div className="space-y-3">
          <div className="flex items-center gap-2.5 text-[var(--primary)] font-bold text-sm">
            <Globe className="w-5 h-5" />
            <span>
              {hasGoogleMap
                ? L10n.text(locale, 'googleMapsEngineValue')
                : L10n.text(locale, 'realMapEngineValue')}
            </span>
          </div>
          <p className="text-sm text-[var(--ink-muted)] leading-relaxed">
            {hasGoogleMap
              ? L10n.text(locale, 'googleMapsHint')
              : L10n.text(locale, 'realMapHint')}
          </p>
          <div className="rounded-xl bg-[var(--surface-elevated)]/60 border border-[var(--outline)]/40 px-4 py-2 divide-y divide-[var(--outline)]/35">
            <DataRowView
              label={L10n.text(locale, 'gisSdkEngine')}
              value={
                state.isEffectiveOffline && !hasCachedOfflineAreas
                  ? L10n.text(locale, 'realMapOfflineBadge')
                  : hasGoogleMap
                  ? L10n.text(locale, 'googleMapsBadge')
                  : L10n.text(locale, 'realMapBadge')
              }
            />
            <DataRowView
              label={L10n.text(locale, 'gisSdkTarget')}
              value={
                hasGoogleMap
                  ? L10n.text(locale, 'googleMapsEngineValue')
                  : L10n.text(locale, 'realMapEngineValue')
              }
            />
            <DataRowView
              label={L10n.text(locale, 'savedOfflineAreas')}
              value={savedOfflineAreas.length}
              mono
            />
          </div>
          <button
            type="button"
            onClick={() => {
              setSdkModalOpen(false);
              setDownloadOpen(true);
            }}
            className="w-full h-11 rounded-xl bg-[var(--primary-container)] text-[var(--on-primary-container)] text-xs font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <Crosshair className="w-4 h-4" />
            <span>{L10n.text(locale, 'downloadArea')}</span>
          </button>
        </div>
      </ModalSheet>

      <ModalSheet
        open={gpsFallbackModalOpen}
        onClose={() => setGpsFallbackModalOpen(false)}
        title={L10n.pick(locale, 'Joylashuvni aniqlash', 'Определение местоположения', 'Set your location')}
        maxWidthClass="max-w-md"
      >
        <div className="space-y-3">
          {gpsFailureReason && (
            <p className="text-xs font-semibold text-[var(--ink-muted)] leading-relaxed">
              {getGpsErrorMessage(gpsFailureReason, locale)}
            </p>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              disabled={gpsBusy}
              onClick={() => {
                setGpsFallbackModalOpen(false);
                void handleToggleTracking();
              }}
              className="flex-1 h-10 rounded-xl border border-[var(--outline)] text-xs font-bold text-[var(--ink)] cursor-pointer disabled:opacity-50"
            >
              {L10n.text(locale, 'retry')}
            </button>
            <button
              type="button"
              onClick={() => {
                setGpsFallbackModalOpen(false);
                setManualLocationMode(true);
                showMessage(
                  L10n.pick(
                    locale,
                    'Xaritada aniq turgan joyingizni bosing.',
                    'Нажмите на карте ваше точное местоположение.',
                    'Tap your exact location on the map.'
                  )
                );
              }}
              className="flex-1 h-10 rounded-xl bg-[var(--primary)] text-[var(--on-primary)] text-xs font-bold cursor-pointer"
            >
              {L10n.pick(locale, 'Xaritadan belgilash', 'Указать на карте', 'Pick on map')}
            </button>
          </div>
          <div className="pt-1">
            <p className="text-[11px] font-bold text-[var(--ink-muted)] mb-2">
              {L10n.pick(locale, 'Yoki hududni tanlang:', 'Или выберите регион:', 'Or jump to a region:')}
            </p>
            <div className="grid grid-cols-2 gap-1.5 max-h-52 overflow-y-auto pr-1">
              {regions.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => applyManualLocation({ lat: r.centerLat, lon: r.centerLon }, 11)}
                  className="px-2.5 py-2 rounded-xl border border-[var(--outline)]/50 bg-[var(--surface-elevated)]/50 text-left text-xs font-semibold text-[var(--ink)] hover:border-[var(--primary)] cursor-pointer truncate"
                >
                  {localizedRegionName(r, locale)}
                </button>
              ))}
            </div>
          </div>
        </div>
      </ModalSheet>
    </div>
  );
};
