import React, { useEffect, useRef, useState } from 'react';
import maplibregl, { StyleSpecification } from 'maplibre-gl';
import {
  BaseMapType,
  GeoBounds,
  GeoPoint,
  GisRegistryItem,
  MapDetailLayer,
  MapViewport,
  MarkerCluster,
} from '../types/gis';
import { boundsToPolygonRing } from '../core/offlineMapManager';
import { MAP_HOST, mapStyleUrl, mapTransformRequest } from '../core/offlineTiles';
import { geometryParts } from '../core/geoUtils';
import { statusMapHex } from '../theme/colors';

/** Name the map styles give to the OpenStreetMap data. */
const PLANET_SOURCE = 'openmaptiles';
const ELEVATION_TILES =
  'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

function buildSatelliteStyleSpec(darkTheme: boolean): StyleSpecification {
  return {
    version: 8,
    name: 'FVV Satellite Imagery',
    glyphs: `${MAP_HOST}fonts/{fontstack}/{range}.pbf`,
    sources: {
      'esri-world-imagery': {
        type: 'raster',
        tiles: [
          'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        ],
        tileSize: 256,
        maxzoom: 19,
        attribution: 'Powered by Esri | Esri, Maxar, Earthstar Geographics',
      },
      'esri-reference-labels': {
        type: 'raster',
        tiles: [
          'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
        ],
        tileSize: 256,
        maxzoom: 19,
      },
      'esri-reference-roads': {
        type: 'raster',
        tiles: [
          'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}',
        ],
        tileSize: 256,
        maxzoom: 19,
      },
    },
    layers: [
      {
        id: 'esri-satellite-base',
        type: 'raster',
        source: 'esri-world-imagery',
        paint: {
          'raster-brightness-max': darkTheme ? 0.88 : 1.0,
          'raster-contrast': 0.08,
          'raster-fade-duration': 120,
        },
      },
      {
        id: 'esri-satellite-roads',
        type: 'raster',
        source: 'esri-reference-roads',
        paint: {
          'raster-opacity': 0.72,
          'raster-fade-duration': 120,
        },
      },
      {
        id: 'esri-satellite-labels',
        type: 'raster',
        source: 'esri-reference-labels',
        paint: {
          'raster-opacity': 0.95,
          'raster-fade-duration': 120,
        },
      },
    ],
  };
}

function resolveMapStyle(
  darkTheme: boolean,
  baseMapType: BaseMapType
): string | StyleSpecification {
  if (baseMapType === 'satellite') {
    return buildSatelliteStyleSpec(darkTheme);
  }
  return mapStyleUrl(darkTheme);
}

function canvasZoomToMapLibre(canvasZoom: number): number {
  const log2 = Math.log(Math.max(0.5, canvasZoom)) / Math.LN2;
  return Math.max(3.5, Math.min(19.0, 5.2 + 2.2 * log2));
}

function showsViewport(map: maplibregl.Map, viewport: MapViewport): boolean {
  const { lat, lng } = map.getCenter();
  return (
    Math.abs(lat - viewport.centerLat) < 0.0004 &&
    Math.abs(lng - viewport.centerLon) < 0.0004 &&
    Math.abs(map.getZoom() - canvasZoomToMapLibre(viewport.zoom)) < 0.08
  );
}

function mapLibreZoomToCanvas(mlZoom: number): number {
  return Math.max(0.5, Math.min(256, Math.pow(2, (mlZoom - 5.2) / 2.2)));
}

function buildGeometryGeoJson(markers: GisRegistryItem[]): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  for (const item of markers) {
    const color = statusMapHex(item.operationalStatus);
    for (const geom of geometryParts(item.parsedGeometry)) {
      if (geom.type === 'LineString' && geom.points.length >= 2) {
        features.push({
          type: 'Feature',
          properties: { color, id: item.id },
          geometry: {
            type: 'LineString',
            coordinates: geom.points.map((p) => [p.lon, p.lat]),
          },
        });
      } else if (geom.type === 'Polygon') {
        const rings = geom.rings
          .filter((r) => r.length >= 3)
          .map((r) => {
            const closed =
              r[0].lat === r[r.length - 1].lat && r[0].lon === r[r.length - 1].lon
                ? r
                : [...r, r[0]];
            return closed.map((p) => [p.lon, p.lat]);
          });
        if (rings.length > 0) {
          features.push({
            type: 'Feature',
            properties: { color, id: item.id },
            geometry: { type: 'Polygon', coordinates: rings },
          });
        }
      }
    }
  }
  return { type: 'FeatureCollection', features };
}

function buildMarkersGeoJson(
  markers: GisRegistryItem[],
  selectedMarkerId: string | null
): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: markers.map((item) => ({
      type: 'Feature',
      properties: {
        id: item.id,
        code: item.code,
        color: statusMapHex(item.operationalStatus),
        selected: item.id === selectedMarkerId,
      },
      geometry: {
        type: 'Point',
        coordinates: [item.markerCoordinate.lon, item.markerCoordinate.lat],
      },
    })),
  };
}

/** Layers of each map detail. All of them come from OpenStreetMap and public elevation data. */
const DETAIL_LAYERS: Partial<Record<MapDetailLayer, string[]>> = {
  relief: ['fvv-relief-shade', 'fvv-relief-peaks'],
  cycling: ['fvv-cycling-lines'],
  transit: ['fvv-transit-casing', 'fvv-transit-lines', 'fvv-transit-stops', 'fvv-transit-names'],
};

function ensureElevationLayer(map: maplibregl.Map) {
  if (map.getSource('fvv-elevation')) return;
  const firstLabel = map.getStyle().layers?.find((layer) => layer.type === 'symbol')?.id;
  map.addSource('fvv-elevation', {
    type: 'raster-dem',
    tiles: [ELEVATION_TILES],
    encoding: 'terrarium',
    tileSize: 256,
    maxzoom: 13,
    attribution:
      '<a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank">Terrain Tiles</a>',
  });
  map.addLayer(
    {
      id: 'fvv-relief-shade',
      type: 'hillshade',
      source: 'fvv-elevation',
      layout: { visibility: 'none' },
      paint: { 'hillshade-exaggeration': 0.6 },
    },
    firstLabel
  );
}

function addDetailLayers(map: maplibregl.Map) {
  if (!map.getSource(PLANET_SOURCE)) return;
  const hidden = { visibility: 'none' } as const;
  const planet = { source: PLANET_SOURCE, layout: { ...hidden } } as const;
  const lines = { ...hidden, 'line-cap': 'round', 'line-join': 'round' } as const;
  const isRail: maplibregl.FilterSpecification = [
    'all',
    ['in', ['get', 'class'], ['literal', ['rail', 'transit']]],
    ['!', ['has', 'service']],
  ];
  const isStop: maplibregl.FilterSpecification = [
    'in',
    ['get', 'class'],
    ['literal', ['railway', 'bus']],
  ];
  if (!map.getLayer('fvv-relief-peaks')) {
    map.addLayer({
      ...planet,
      id: 'fvv-relief-peaks',
      type: 'symbol',
      'source-layer': 'mountain_peak',
      layout: {
        ...hidden,
        'text-field': [
          'concat',
          '▲ ',
          ['coalesce', ['get', 'name'], ''],
          ['case', ['has', 'ele'], ['concat', '\n', ['get', 'ele'], ' m'], ''],
        ],
        'text-font': ['Noto Sans Bold'],
        'text-size': 11,
      },
      paint: { 'text-color': '#713F12', 'text-halo-color': '#FEF9C3', 'text-halo-width': 1.5 },
    });
  }
  if (!map.getLayer('fvv-cycling-lines')) {
    map.addLayer({
      ...planet,
      id: 'fvv-cycling-lines',
      type: 'line',
      'source-layer': 'transportation',
      filter: ['any', ['==', ['get', 'subclass'], 'cycleway'], ['==', ['get', 'bicycle'], 'designated']],
      layout: lines,
      paint: { 'line-color': '#16A34A', 'line-width': 4, 'line-dasharray': [3, 1.5] },
    });
  }
  if (!map.getLayer('fvv-transit-casing')) {
    map.addLayer({
      ...planet,
      id: 'fvv-transit-casing',
      type: 'line',
      'source-layer': 'transportation',
      filter: isRail,
      layout: lines,
      paint: { 'line-color': '#FFFFFF', 'line-width': 5, 'line-opacity': 0.7 },
    });
  }
  if (!map.getLayer('fvv-transit-lines')) {
    map.addLayer({
      ...planet,
      id: 'fvv-transit-lines',
      type: 'line',
      'source-layer': 'transportation',
      filter: isRail,
      layout: lines,
      paint: {
        'line-color': ['match', ['get', 'class'], 'transit', '#DC2626', '#2563EB'],
        'line-width': 3,
      },
    });
  }
  if (!map.getLayer('fvv-transit-stops')) {
    map.addLayer({
      ...planet,
      id: 'fvv-transit-stops',
      type: 'circle',
      'source-layer': 'poi',
      filter: isStop,
      layout: hidden,
      paint: {
        'circle-color': ['match', ['get', 'class'], 'railway', '#DC2626', '#0D9488'],
        'circle-radius': ['match', ['get', 'class'], 'railway', 6, 4],
        'circle-stroke-width': 2,
        'circle-stroke-color': '#FFFFFF',
      },
    });
  }
  if (!map.getLayer('fvv-transit-names')) {
    map.addLayer({
      ...planet,
      id: 'fvv-transit-names',
      type: 'symbol',
      'source-layer': 'poi',
      filter: isStop,
      layout: {
        ...hidden,
        'text-field': ['coalesce', ['get', 'name'], ''],
        'text-font': ['Noto Sans Regular'],
        'text-size': 11,
        'text-offset': [0, 0.9],
        'text-anchor': 'top',
        'text-optional': true,
      },
      paint: { 'text-color': '#0F172A', 'text-halo-color': '#FFFFFF', 'text-halo-width': 1.5 },
    });
  }
}

function showDetailLayers(
  map: maplibregl.Map,
  baseMapType: BaseMapType,
  activeDetails: Set<MapDetailLayer>
) {
  const reliefOn = activeDetails.has('relief') || baseMapType === 'terrain';
  if (reliefOn) {
    try {
      ensureElevationLayer(map);
    } catch {
      // Elevation overlay is optional.
    }
  }
  for (const [detail, layers] of Object.entries(DETAIL_LAYERS)) {
    const isOn =
      activeDetails.has(detail as MapDetailLayer) ||
      (detail === 'relief' && baseMapType === 'terrain');
    layers.forEach((id) => {
      if (map.getLayer(id)) {
        map.setLayoutProperty(id, 'visibility', isOn ? 'visible' : 'none');
      }
    });
  }
}

function buildOverlayGeoJson(params: {
  measurePoints: GeoPoint[];
  userLocation: GeoPoint | null;
  emergencyPin: GeoPoint | null;
  activeRoutePoints: GeoPoint[];
  activeRouteWarning: boolean;
  downloadPreviewBounds: GeoBounds | null;
  savedAreaBounds: GeoBounds[];
}): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  params.savedAreaBounds.forEach((b) => {
    features.push({
      type: 'Feature',
      properties: { kind: 'saved_offline_bounds' },
      geometry: {
        type: 'Polygon',
        coordinates: [boundsToPolygonRing(b).map((p) => [p.lon, p.lat])],
      },
    });
  });
  if (params.downloadPreviewBounds) {
    features.push({
      type: 'Feature',
      properties: { kind: 'download_preview_bounds' },
      geometry: {
        type: 'Polygon',
        coordinates: [boundsToPolygonRing(params.downloadPreviewBounds).map((p) => [p.lon, p.lat])],
      },
    });
  }
  if (params.activeRoutePoints.length >= 2) {
    const routeColor = params.activeRouteWarning ? '#F59E0B' : '#10B981';
    features.push({
      type: 'Feature',
      properties: { kind: 'active_route', routeColor },
      geometry: {
        type: 'LineString',
        coordinates: params.activeRoutePoints.map((p) => [p.lon, p.lat]),
      },
    });
    const dest = params.activeRoutePoints[params.activeRoutePoints.length - 1];
    features.push({
      type: 'Feature',
      properties: { kind: 'route_dest', routeColor },
      geometry: { type: 'Point', coordinates: [dest.lon, dest.lat] },
    });
  }
  if (params.measurePoints.length >= 2) {
    features.push({
      type: 'Feature',
      properties: { kind: 'measure_line' },
      geometry: {
        type: 'LineString',
        coordinates: params.measurePoints.map((p) => [p.lon, p.lat]),
      },
    });
  }
  params.measurePoints.forEach((pt) => {
    features.push({
      type: 'Feature',
      properties: { kind: 'measure_point' },
      geometry: { type: 'Point', coordinates: [pt.lon, pt.lat] },
    });
  });
  if (params.userLocation) {
    features.push({
      type: 'Feature',
      properties: { kind: 'user_gps' },
      geometry: {
        type: 'Point',
        coordinates: [params.userLocation.lon, params.userLocation.lat],
      },
    });
  }
  if (params.emergencyPin) {
    features.push({
      type: 'Feature',
      properties: { kind: 'emergency_pin' },
      geometry: {
        type: 'Point',
        coordinates: [params.emergencyPin.lon, params.emergencyPin.lat],
      },
    });
  }
  return { type: 'FeatureCollection', features };
}

interface UzbekistanRealMapViewProps {
  markers: GisRegistryItem[];
  darkTheme: boolean;
  baseMapType?: BaseMapType;
  activeDetails?: Set<MapDetailLayer>;
  exclusiveMapTap?: boolean;
  viewport: MapViewport;
  onViewportChange: (vp: MapViewport) => void;
  measurePoints: GeoPoint[];
  userLocation: GeoPoint | null;
  emergencyPin: GeoPoint | null;
  activeRoutePoints: GeoPoint[];
  activeRouteWarning: boolean;
  downloadPreviewBounds: GeoBounds | null;
  savedAreaBounds: GeoBounds[];
  isTrackingLocation: boolean;
  onUserGestureStoppedTracking: () => void;
  selectedMarkerId: string | null;
  onMarkerTap: (marker: GisRegistryItem) => void;
  onClusterTap: (cluster: MarkerCluster) => void;
  onMapTap: ((pt: GeoPoint) => void) | null;
  onMapLongPress: ((pt: GeoPoint) => void) | null;
  onTransitStopTap?: (name: string, kind: 'rail' | 'bus') => void;
  onMapLoadFailed: () => void;
}

const EMPTY_DETAILS = new Set<MapDetailLayer>();

export const UzbekistanRealMapView: React.FC<UzbekistanRealMapViewProps> = ({
  markers,
  darkTheme,
  baseMapType = 'standard',
  activeDetails = EMPTY_DETAILS,
  exclusiveMapTap = false,
  viewport,
  onViewportChange,
  measurePoints,
  userLocation,
  emergencyPin,
  activeRoutePoints,
  activeRouteWarning,
  downloadPreviewBounds,
  savedAreaBounds,
  isTrackingLocation,
  onUserGestureStoppedTracking,
  selectedMarkerId,
  onMarkerTap,
  onClusterTap,
  onMapTap,
  onMapLongPress,
  onTransitStopTap,
  onMapLoadFailed,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [styleLoaded, setStyleLoaded] = useState(false);
  const programmaticMoveRef = useRef(false);

  const propsRef = useRef({
    viewport,
    markers,
    baseMapType,
    activeDetails,
    exclusiveMapTap,
    selectedMarkerId,
    measurePoints,
    userLocation,
    emergencyPin,
    activeRoutePoints,
    activeRouteWarning,
    downloadPreviewBounds,
    savedAreaBounds,
    isTrackingLocation,
    onUserGestureStoppedTracking,
    onMarkerTap,
    onClusterTap,
    onMapTap,
    onMapLongPress,
    onTransitStopTap,
    onViewportChange,
    onMapLoadFailed,
  });
  propsRef.current = {
    viewport,
    markers,
    baseMapType,
    activeDetails,
    exclusiveMapTap,
    selectedMarkerId,
    measurePoints,
    userLocation,
    emergencyPin,
    activeRoutePoints,
    activeRouteWarning,
    downloadPreviewBounds,
    savedAreaBounds,
    isTrackingLocation,
    onUserGestureStoppedTracking,
    onMarkerTap,
    onClusterTap,
    onMapTap,
    onMapLongPress,
    onTransitStopTap,
    onViewportChange,
    onMapLoadFailed,
  };

  const currentStyleKeyRef = useRef<string>('');

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let map: maplibregl.Map;
    try {
      const initialVp = propsRef.current.viewport;
      const initialKey = `${darkTheme}:${baseMapType === 'satellite' ? 'satellite' : 'vector'}`;
      currentStyleKeyRef.current = initialKey;
      map = new maplibregl.Map({
        container,
        style: resolveMapStyle(darkTheme, baseMapType),
        center: [initialVp.centerLon, initialVp.centerLat],
        zoom: canvasZoomToMapLibre(initialVp.zoom),
        minZoom: 3.5,
        maxZoom: 19.0,
        maxBounds: [
          [53.5, 35.0],
          [75.5, 47.5],
        ],
        fadeDuration: 100,
        maxTileCacheSize: 256,
        dragRotate: false,
        pitchWithRotate: false,
        touchPitch: false,
        cooperativeGestures: false,
        attributionControl: { compact: true },
        transformRequest: mapTransformRequest,
      });
    } catch {
      propsRef.current.onMapLoadFailed();
      return;
    }

    mapRef.current = map;

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            map.resize();
          })
        : null;
    resizeObserver?.observe(container);

    const installLayers = () => {
      const p = propsRef.current;
      const geomData = buildGeometryGeoJson(p.markers);
      const markersData = buildMarkersGeoJson(p.markers, p.selectedMarkerId);
      const overlayData = buildOverlayGeoJson({
        measurePoints: p.measurePoints,
        userLocation: p.userLocation,
        emergencyPin: p.emergencyPin,
        activeRoutePoints: p.activeRoutePoints,
        activeRouteWarning: p.activeRouteWarning,
        downloadPreviewBounds: p.downloadPreviewBounds,
        savedAreaBounds: p.savedAreaBounds,
      });

      try {
        addDetailLayers(map);
        showDetailLayers(map, p.baseMapType, p.activeDetails);
      } catch {
        // Detail layers are optional; base map and markers still render.
      }

      if (!map.getSource('fvv-geometries-source')) {
        map.addSource('fvv-geometries-source', { type: 'geojson', data: geomData });
        map.addLayer({
          id: 'fvv-polygons-layer',
          type: 'fill',
          source: 'fvv-geometries-source',
          filter: ['==', ['geometry-type'], 'Polygon'],
          paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.24 },
        });
        map.addLayer({
          id: 'fvv-lines-layer',
          type: 'line',
          source: 'fvv-geometries-source',
          filter: ['==', ['geometry-type'], 'LineString'],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': ['get', 'color'], 'line-width': 3.5 },
        });
      }

      if (!map.getSource('fvv-markers-source')) {
        map.addSource('fvv-markers-source', {
          type: 'geojson',
          data: markersData,
          cluster: true,
          clusterRadius: 36,
          clusterMaxZoom: 9.5,
        });
        map.addLayer({
          id: 'fvv-clusters-halo',
          type: 'circle',
          source: 'fvv-markers-source',
          filter: ['has', 'point_count'],
          paint: {
            'circle-color': '#0D9488',
            'circle-opacity': 0.25,
            'circle-radius': ['step', ['get', 'point_count'], 22, 5, 26, 15, 30],
          },
        });
        map.addLayer({
          id: 'fvv-clusters-circle',
          type: 'circle',
          source: 'fvv-markers-source',
          filter: ['has', 'point_count'],
          paint: {
            'circle-color': ['step', ['get', 'point_count'], '#0D9488', 5, '#0284C7', 15, '#D97706'],
            'circle-radius': ['step', ['get', 'point_count'], 16, 5, 19, 15, 22],
            'circle-stroke-width': 2.5,
            'circle-stroke-color': '#FFFFFF',
          },
        });
        map.addLayer({
          id: 'fvv-clusters-count',
          type: 'symbol',
          source: 'fvv-markers-source',
          filter: ['has', 'point_count'],
          layout: {
            'text-field': ['to-string', ['get', 'point_count']],
            'text-font': ['Noto Sans Bold'],
            'text-size': 13,
            'text-ignore-placement': true,
            'text-allow-overlap': true,
          },
          paint: { 'text-color': '#FFFFFF' },
        });
        map.addLayer({
          id: 'fvv-unclustered-markers',
          type: 'circle',
          source: 'fvv-markers-source',
          filter: ['!', ['has', 'point_count']],
          paint: {
            'circle-color': ['get', 'color'],
            'circle-radius': ['case', ['==', ['get', 'selected'], true], 11, 7.5],
            'circle-stroke-width': 2.5,
            'circle-stroke-color': '#FFFFFF',
          },
        });
      }

      if (!map.getSource('fvv-overlay-source')) {
        map.addSource('fvv-overlay-source', { type: 'geojson', data: overlayData });
        map.addLayer({
          id: 'fvv-offline-saved-fill',
          type: 'fill',
          source: 'fvv-overlay-source',
          filter: ['==', ['get', 'kind'], 'saved_offline_bounds'],
          paint: { 'fill-color': '#10B981', 'fill-opacity': 0.08 },
        });
        map.addLayer({
          id: 'fvv-offline-saved-line',
          type: 'line',
          source: 'fvv-overlay-source',
          filter: ['==', ['get', 'kind'], 'saved_offline_bounds'],
          paint: { 'line-color': '#10B981', 'line-width': 1.5, 'line-dasharray': [4, 3] },
        });
        map.addLayer({
          id: 'fvv-offline-preview-fill',
          type: 'fill',
          source: 'fvv-overlay-source',
          filter: ['==', ['get', 'kind'], 'download_preview_bounds'],
          paint: { 'fill-color': '#0EA5E9', 'fill-opacity': 0.16 },
        });
        map.addLayer({
          id: 'fvv-offline-preview-line',
          type: 'line',
          source: 'fvv-overlay-source',
          filter: ['==', ['get', 'kind'], 'download_preview_bounds'],
          paint: { 'line-color': '#0284C7', 'line-width': 2.8, 'line-dasharray': [3, 2] },
        });
        map.addLayer({
          id: 'fvv-active-route-casing',
          type: 'line',
          source: 'fvv-overlay-source',
          filter: ['==', ['get', 'kind'], 'active_route'],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': '#081320', 'line-width': 8.5 },
        });
        map.addLayer({
          id: 'fvv-active-route-line',
          type: 'line',
          source: 'fvv-overlay-source',
          filter: ['==', ['get', 'kind'], 'active_route'],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': ['get', 'routeColor'], 'line-width': 4.5 },
        });
        map.addLayer({
          id: 'fvv-active-route-dest',
          type: 'circle',
          source: 'fvv-overlay-source',
          filter: ['==', ['get', 'kind'], 'route_dest'],
          paint: {
            'circle-color': ['get', 'routeColor'],
            'circle-radius': 10,
            'circle-stroke-width': 3,
            'circle-stroke-color': '#FFFFFF',
          },
        });
        map.addLayer({
          id: 'fvv-measure-line-layer',
          type: 'line',
          source: 'fvv-overlay-source',
          filter: ['==', ['get', 'kind'], 'measure_line'],
          paint: { 'line-color': '#0EA5E9', 'line-width': 3, 'line-dasharray': [3, 2] },
        });
        map.addLayer({
          id: 'fvv-measure-points-layer',
          type: 'circle',
          source: 'fvv-overlay-source',
          filter: ['==', ['get', 'kind'], 'measure_point'],
          paint: {
            'circle-color': '#F59E0B',
            'circle-radius': 6.5,
            'circle-stroke-width': 2,
            'circle-stroke-color': '#FFFFFF',
          },
        });
        map.addLayer({
          id: 'fvv-gps-halo-layer',
          type: 'circle',
          source: 'fvv-overlay-source',
          filter: ['==', ['get', 'kind'], 'user_gps'],
          paint: { 'circle-color': '#06B6D4', 'circle-opacity': 0.28, 'circle-radius': 18 },
        });
        map.addLayer({
          id: 'fvv-gps-dot-layer',
          type: 'circle',
          source: 'fvv-overlay-source',
          filter: ['==', ['get', 'kind'], 'user_gps'],
          paint: {
            'circle-color': '#0284C7',
            'circle-radius': 7,
            'circle-stroke-width': 2.5,
            'circle-stroke-color': '#FFFFFF',
          },
        });
        map.addLayer({
          id: 'fvv-emergency-pin-halo-layer',
          type: 'circle',
          source: 'fvv-overlay-source',
          filter: ['==', ['get', 'kind'], 'emergency_pin'],
          paint: { 'circle-color': '#DC2626', 'circle-opacity': 0.32, 'circle-radius': 24 },
        });
        map.addLayer({
          id: 'fvv-emergency-pin-core-layer',
          type: 'circle',
          source: 'fvv-overlay-source',
          filter: ['==', ['get', 'kind'], 'emergency_pin'],
          paint: {
            'circle-color': '#DC2626',
            'circle-radius': 10.5,
            'circle-stroke-width': 3,
            'circle-stroke-color': '#FFFFFF',
          },
        });
      }
      setStyleLoaded(true);
    };

    let styleArrived = false;
    map.on('style.load', () => {
      styleArrived = true;
      installLayers();
    });

    // Only report fatal style failure (not benign single-tile or font warnings).
    map.on('error', (ev) => {
      const msg = String((ev as { error?: { message?: string } })?.error?.message ?? '');
      if (!styleArrived && /style|Failed to fetch|NetworkError|HTTP 5|HTTP 404/i.test(msg)) {
        // Wait briefly before falling back in case a transient request is retrying.
        if (msg.includes('/styles/')) {
          propsRef.current.onMapLoadFailed();
        }
      }
    });

    const interactiveLayers = [
      'fvv-unclustered-markers',
      'fvv-clusters-circle',
      'fvv-lines-layer',
      'fvv-polygons-layer',
      'fvv-transit-stops',
    ];
    interactiveLayers.forEach((layerId) => {
      map.on('mouseenter', layerId, () => {
        map.getCanvas().style.cursor = 'pointer';
      });
      map.on('mouseleave', layerId, () => {
        map.getCanvas().style.cursor = '';
      });
    });

    map.on('dragstart', () => {
      if (propsRef.current.isTrackingLocation) {
        propsRef.current.onUserGestureStoppedTracking();
      }
    });

    map.on('moveend', () => {
      if (programmaticMoveRef.current) {
        programmaticMoveRef.current = false;
        return;
      }
      // The map also reports a move when only its layout changed; passing that on could undo
      // a new viewport that has not reached the map yet.
      if (showsViewport(map, propsRef.current.viewport)) return;
      const c = map.getCenter();
      propsRef.current.onViewportChange({
        centerLat: c.lat,
        centerLon: c.lng,
        zoom: mapLibreZoomToCanvas(map.getZoom()),
      });
    });

    map.on('click', (e) => {
      const p = propsRef.current;
      if (p.exclusiveMapTap && p.onMapTap) {
        p.onMapTap({ lat: e.lngLat.lat, lon: e.lngLat.lng });
        return;
      }

      // Check markers first
      if (map.getLayer('fvv-unclustered-markers')) {
        const hits = map.queryRenderedFeatures(e.point, { layers: ['fvv-unclustered-markers'] });
        const hitId = hits[0]?.properties?.id as string | undefined;
        if (hitId) {
          const found = p.markers.find((m) => m.id === hitId);
          if (found) {
            p.onMarkerTap(found);
            return;
          }
        }
      }

      // Check clusters
      if (map.getLayer('fvv-clusters-circle')) {
        const clusters = map.queryRenderedFeatures(e.point, { layers: ['fvv-clusters-circle'] });
        const clusterFeat = clusters[0];
        if (clusterFeat) {
          const camZoom = map.getZoom();
          const count = Number(clusterFeat.properties?.point_count ?? 2);
          if (camZoom < 12.5) {
            map.easeTo({
              center: e.lngLat,
              zoom: Math.min(15.0, camZoom + 2.4),
              duration: 380,
            });
          } else {
            const nearby = [...p.markers]
              .sort((a, b) => {
                const da =
                  (a.markerCoordinate.lat - e.lngLat.lat) ** 2 +
                  (a.markerCoordinate.lon - e.lngLat.lng) ** 2;
                const db =
                  (b.markerCoordinate.lat - e.lngLat.lat) ** 2 +
                  (b.markerCoordinate.lon - e.lngLat.lng) ** 2;
                return da - db;
              })
              .slice(0, Math.max(2, count));
            if (nearby.length > 0) {
              p.onClusterTap({
                id: `ml_cluster_${e.lngLat.lat}_${e.lngLat.lng}`,
                center: { lat: e.lngLat.lat, lon: e.lngLat.lng },
                items: nearby,
              });
            }
          }
          return;
        }
      }

      const [stop] = map.getLayer('fvv-transit-stops')
        ? map.queryRenderedFeatures(e.point, { layers: ['fvv-transit-stops'] })
        : [];
      if (stop?.properties.name && p.onTransitStopTap) {
        p.onTransitStopTap(
          stop.properties.name as string,
          stop.properties.class === 'railway' ? 'rail' : 'bus'
        );
        return;
      }

      // Check lines and polygons (e.g. water/gas pipelines, reservoirs, zones)
      const geometryLayers = ['fvv-lines-layer', 'fvv-polygons-layer'].filter((id) =>
        Boolean(map.getLayer(id))
      );
      if (geometryLayers.length > 0) {
        const geomHits = map.queryRenderedFeatures(e.point, { layers: geometryLayers });
        const geomId = geomHits[0]?.properties?.id as string | undefined;
        if (geomId) {
          const found = p.markers.find((m) => m.id === geomId);
          if (found) {
            p.onMarkerTap(found);
            return;
          }
        }
      }

      if (p.onMapTap) {
        p.onMapTap({ lat: e.lngLat.lat, lon: e.lngLat.lng });
      }
    });

    map.on('contextmenu', (e) => {
      if (propsRef.current.onMapLongPress) {
        e.preventDefault();
        propsRef.current.onMapLongPress({ lat: e.lngLat.lat, lon: e.lngLat.lng });
      }
    });

    return () => {
      resizeObserver?.disconnect();
      setStyleLoaded(false);
      map.remove();
      mapRef.current = null;
    };
    // Keep a single WebGL instance; theme and base map switch smoothly via setStyle below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Smoothly switch theme or base map style without destroying the WebGL context
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const nextKey = `${darkTheme}:${baseMapType === 'satellite' ? 'satellite' : 'vector'}`;
    if (currentStyleKeyRef.current === nextKey) return;
    currentStyleKeyRef.current = nextKey;
    setStyleLoaded(false);
    map.setStyle(resolveMapStyle(darkTheme, baseMapType), { diff: false });
  }, [darkTheme, baseMapType]);

  // Update GeoJSON data whenever layers or activeDetails change
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleLoaded) return;
    const geomSrc = map.getSource('fvv-geometries-source') as maplibregl.GeoJSONSource | undefined;
    const markerSrc = map.getSource('fvv-markers-source') as maplibregl.GeoJSONSource | undefined;
    const overlaySrc = map.getSource('fvv-overlay-source') as maplibregl.GeoJSONSource | undefined;
    showDetailLayers(map, baseMapType, activeDetails);
    geomSrc?.setData(buildGeometryGeoJson(markers));
    markerSrc?.setData(buildMarkersGeoJson(markers, selectedMarkerId));
    overlaySrc?.setData(
      buildOverlayGeoJson({
        measurePoints,
        userLocation,
        emergencyPin,
        activeRoutePoints,
        activeRouteWarning,
        downloadPreviewBounds,
        savedAreaBounds,
      })
    );
  }, [
    styleLoaded,
    baseMapType,
    activeDetails,
    markers,
    selectedMarkerId,
    measurePoints,
    userLocation,
    emergencyPin,
    activeRoutePoints,
    activeRouteWarning,
    downloadPreviewBounds,
    savedAreaBounds,
  ]);

  // Sync programmatic viewport moves
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!showsViewport(map, viewport)) {
      programmaticMoveRef.current = true;
      map.easeTo({
        center: [viewport.centerLon, viewport.centerLat],
        zoom: canvasZoomToMapLibre(viewport.zoom),
        duration: 240,
      });
    }
  }, [viewport]);

  return <div ref={containerRef} className="w-full h-full touch-none" />;
};
