import { GeoBounds, GeoPoint, MapViewport, RegionEntity } from '../types/gis';

export type TileDetailPresetId = 'OVERVIEW' | 'CITY' | 'STREET';

export interface TileDetailPreset {
  id: TileDetailPresetId;
  minZoom: number;
  maxZoom: number;
  labelKey: string;
}

export const TILE_DETAIL_PRESETS: TileDetailPreset[] = [
  { id: 'OVERVIEW', minZoom: 6, maxZoom: 10, labelKey: 'detailOverview' },
  { id: 'CITY', minZoom: 8, maxZoom: 12, labelKey: 'detailCity' },
  { id: 'STREET', minZoom: 10, maxZoom: 14, labelKey: 'detailStreet' },
];

export interface OfflineAreaRecord {
  id: number;
  name: string;
  bounds: GeoBounds;
  minZoom: number;
  maxZoom: number;
  completedResources: number;
  requiredResources: number;
  completedBytes: number;
  isComplete: boolean;
  isActive: boolean;
  errorMessage?: string | null;
  /** Absent on areas of older versions, which only pretended to store the map. */
  isStored?: boolean;
}

export function boundsCenter(bounds: GeoBounds): GeoPoint {
  return {
    lat: (bounds.northLat + bounds.southLat) / 2.0,
    lon: (bounds.eastLon + bounds.westLon) / 2.0,
  };
}

export function boundsToPolygonRing(bounds: GeoBounds): GeoPoint[] {
  return [
    { lat: bounds.northLat, lon: bounds.westLon },
    { lat: bounds.northLat, lon: bounds.eastLon },
    { lat: bounds.southLat, lon: bounds.eastLon },
    { lat: bounds.southLat, lon: bounds.westLon },
    { lat: bounds.northLat, lon: bounds.westLon },
  ];
}

function lonToTileX(lon: number, zoom: number): number {
  const n = Math.pow(2, zoom);
  return Math.max(0, Math.min((1 << zoom) - 1, Math.floor(((lon + 180.0) / 360.0) * n)));
}

function latToTileY(lat: number, zoom: number): number {
  const clampedLat = Math.max(-85.0511, Math.min(85.0511, lat));
  const latRad = (clampedLat * Math.PI) / 180.0;
  const n = Math.pow(2, zoom);
  const y = ((1.0 - Math.log(Math.tan(latRad) + 1.0 / Math.cos(latRad)) / Math.PI) / 2.0) * n;
  return Math.max(0, Math.min((1 << zoom) - 1, Math.floor(y)));
}

/** Above this the download would take very long and strain the free map service. */
export const MAX_DOWNLOAD_TILES = 6000;

const AVERAGE_TILE_BYTES = 24576;

function tileRange(bounds: GeoBounds, zoom: number) {
  return {
    xMin: lonToTileX(bounds.westLon, zoom),
    xMax: lonToTileX(bounds.eastLon, zoom),
    yMin: latToTileY(bounds.northLat, zoom),
    yMax: latToTileY(bounds.southLat, zoom),
  };
}

/** Tiles ([z, x, y]) of an area from the whole country down to its most detailed zoom. */
export function downloadedTiles(bounds: GeoBounds, maxZoom: number): number[][] {
  const tiles: number[][] = [];
  for (let z = 0; z <= maxZoom; z++) {
    const { xMin, xMax, yMin, yMax } = tileRange(bounds, z);
    for (let x = xMin; x <= xMax; x++) for (let y = yMin; y <= yMax; y++) tiles.push([z, x, y]);
  }
  return tiles;
}

export const OfflineTileEstimator = {
  estimateTileCount(bounds: GeoBounds, maxZoom: number): number {
    let total = 0;
    for (let z = 0; z <= maxZoom; z++) {
      const { xMin, xMax, yMin, yMax } = tileRange(bounds, z);
      total += (xMax - xMin + 1) * (yMax - yMin + 1);
    }
    return total;
  },

  estimateBytes(tileCount: number): number {
    return tileCount * AVERAGE_TILE_BYTES;
  },

  formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${Math.floor(bytes / 1024)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  },

  boundsForViewport(viewport: MapViewport): GeoBounds {
    const latSpan = Math.max(0.08, Math.min(4.5, 7.2 / Math.max(0.75, viewport.zoom)));
    const lonSpan = Math.max(0.1, Math.min(6.0, latSpan / 0.75));
    const halfLat = latSpan / 2.0;
    const halfLon = lonSpan / 2.0;
    const south = Math.max(35.5, Math.min(45.8, viewport.centerLat - halfLat));
    const north = Math.max(south + 0.04, Math.min(46.2, viewport.centerLat + halfLat));
    const west = Math.max(55.0, Math.min(74.0, viewport.centerLon - halfLon));
    const east = Math.max(west + 0.05, Math.min(74.5, viewport.centerLon + halfLon));
    return { northLat: north, southLat: south, eastLon: east, westLon: west };
  },

  boundsForRegion(region: RegionEntity): GeoBounds {
    let halfLat = 0.3;
    let halfLon = 0.42;
    if (region.id === 'UZ-TK') {
      halfLat = 0.14;
      halfLon = 0.18;
    } else if (region.id === 'UZ-QR' || region.id === 'UZ-NW') {
      halfLat = 0.65;
      halfLon = 0.85;
    }
    const south = Math.max(35.5, Math.min(45.8, region.centerLat - halfLat));
    const north = Math.max(south + 0.05, Math.min(46.2, region.centerLat + halfLat));
    const west = Math.max(55.0, Math.min(74.0, region.centerLon - halfLon));
    const east = Math.max(west + 0.05, Math.min(74.5, region.centerLon + halfLon));
    return { northLat: north, southLat: south, eastLon: east, westLon: west };
  },
};
