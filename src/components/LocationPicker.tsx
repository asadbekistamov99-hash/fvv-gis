import React, { useState } from 'react';
import { Layers, Minus, Plus } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { L10n } from '../core/localization';
import { BaseMapType, GeoPoint, GisRegistryItem, MapDetailLayer, MapViewport } from '../types/gis';
import { GisMapViewport } from './GisMapViewport';

const NO_LAYERS = new Set<MapDetailLayer>();
const ZOOM_STEP = 1.4;

/** A map for placing an object exactly: satellite pictures or streets, with the objects already registered. */
export const LocationPicker: React.FC<{
  vertices: GeoPoint[];
  isPoint: boolean;
  /** Registered objects shown for orientation. */
  neighbours: GisRegistryItem[];
  viewport: MapViewport;
  onViewportChange: React.Dispatch<React.SetStateAction<MapViewport>>;
  onPick: (point: GeoPoint) => void;
  onNeighbourTap: (marker: GisRegistryItem) => void;
}> = ({ vertices, isPoint, neighbours, viewport, onViewportChange, onPick, onNeighbourTap }) => {
  const { state, regions, savedOfflineAreas } = useApp();
  const { locale } = state;
  const [baseMap, setBaseMap] = useState<BaseMapType>('satellite');
  const zoomBy = (factor: number) =>
    onViewportChange((vp) => ({ ...vp, zoom: Math.max(1, Math.min(256, vp.zoom * factor)) }));
  const button =
    'w-10 h-10 rounded-xl bg-[var(--surface)]/95 border border-[var(--outline)]/50 shadow-md flex items-center justify-center text-[var(--ink)] cursor-pointer';

  return (
    <div
      data-testid="location_picker"
      className="h-[55vh] min-h-72 max-h-[520px] rounded-2xl overflow-hidden border border-[var(--outline)]/60 relative"
    >
      <GisMapViewport
        locale={locale}
        markers={neighbours}
        regions={regions}
        darkTheme={state.darkTheme}
        offlineMode={state.isEffectiveOffline}
        baseMapType={baseMap}
        activeDetails={NO_LAYERS}
        exclusiveMapTap={false}
        viewport={viewport}
        onViewportChange={onViewportChange}
        measurePoints={isPoint ? [] : vertices}
        userLocation={null}
        emergencyPin={vertices[0] ?? null}
        emergencyModeActive={false}
        activeRoutePoints={[]}
        activeRouteWarning={false}
        downloadPreviewBounds={null}
        savedAreaBounds={[]}
        hasCachedOfflineAreas={savedOfflineAreas.some((area) => area.isComplete)}
        isTrackingLocation={false}
        onUserGestureStoppedTracking={() => {}}
        selectedMarkerId={null}
        onMarkerTap={onNeighbourTap}
        onClusterTap={({ center, items }) =>
          items.length === 1
            ? onNeighbourTap(items[0])
            : onViewportChange((vp) => ({
                centerLat: center.lat,
                centerLon: center.lon,
                zoom: Math.min(256, vp.zoom * ZOOM_STEP),
              }))
        }
        onMapTap={onPick}
        onMapLongPress={null}
        onTransitStopTap={() => {}}
        onStreetViewTap={() => {}}
        onSdkBadgeClick={() => {}}
        showBadge={false}
      />
      <div className="absolute right-2.5 top-2.5 z-10 flex flex-col gap-1.5">
        <button type="button" onClick={() => zoomBy(ZOOM_STEP)} aria-label="Zoom in" data-testid="picker_zoom_in" className={button}>
          <Plus className="w-4 h-4" />
        </button>
        <button type="button" onClick={() => zoomBy(1 / ZOOM_STEP)} aria-label="Zoom out" className={button}>
          <Minus className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => setBaseMap((type) => (type === 'satellite' ? 'standard' : 'satellite'))}
          title={L10n.text(locale, 'layers')}
          aria-label={L10n.text(locale, 'layers')}
          data-testid="picker_base_map"
          className={button}
        >
          <Layers className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
