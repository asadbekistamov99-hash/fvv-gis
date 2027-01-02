import maplibregl from 'maplibre-gl';
import { GeoBounds } from '../types/gis';
import { downloadedTiles } from './offlineMapManager';

export const MAP_HOST = 'https://tiles.openfreemap.org/';
export const PLANET_URL = `${MAP_HOST}planet`;
export const mapStyleUrl = (darkTheme: boolean) =>
  `${MAP_HOST}styles/${darkTheme ? 'dark' : 'liberty'}`;

const PROTOCOL = 'fvvmap';
const CACHE_NAME = 'fvv-map-v1';
const PARALLEL_REQUESTS = 6;

/** The map data moves to a new dated folder every week; a stored tile keeps serving after that. */
export function mapCacheKey(url: string): string {
  return url.replace(/\/planet\/[^/]+\/(?=\d+\/)/, '/planet/stored/');
}

/** Styles and the tile index name the current data, so the network goes first for them. */
const isDescription = (url: string) => /\/(planet|styles\/[a-z]+)$/.test(url);

let cacheOnly = false;
/** With the user's offline mode on, the map must not use the network even where there is one. */
export function setMapCacheOnly(value: boolean) {
  cacheOnly = value;
}

const canStore = () => typeof caches !== 'undefined';
let cachePromise: Promise<Cache> | null = null;

function openMapCache(): Promise<Cache> {
  if (!cachePromise) {
    cachePromise = caches.open(CACHE_NAME).catch((err) => {
      cachePromise = null;
      throw err;
    });
  }
  return cachePromise;
}

async function stored(url: string): Promise<Response | undefined> {
  if (!canStore()) return undefined;
  try {
    return await (await openMapCache()).match(mapCacheKey(url));
  } catch {
    return undefined;
  }
}

async function fetchMapResource(url: string, signal: AbortSignal): Promise<Response> {
  const fromNetwork = async () => {
    if (cacheOnly) throw new Error('The map is in offline mode');
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error(`Map resource: HTTP ${response.status}`);
    return response;
  };
  if (!isDescription(url)) return (await stored(url)) ?? fromNetwork();
  try {
    return await fromNetwork();
  } catch (error) {
    const copy = await stored(url);
    if (copy) return copy;
    throw error;
  }
}

/** Sends every request for the vector map through the stored copy. */
export function registerMapProtocol() {
  maplibregl.addProtocol(PROTOCOL, async (request, abort) => {
    const url = request.url.replace(`${PROTOCOL}://`, 'https://');
    const response = await fetchMapResource(url, abort.signal);
    return { data: request.type === 'json' ? await response.json() : await response.arrayBuffer() };
  });
}

export const mapTransformRequest: maplibregl.RequestTransformFunction = (url) => ({
  url: url.startsWith(MAP_HOST) ? url.replace('https://', `${PROTOCOL}://`) : url,
});

const tileKey = ([z, x, y]: number[]) => `${MAP_HOST}planet/stored/${z}/${x}/${y}.pbf`;

/** Everything besides the tiles that both map styles need: glyphs for Uzbek, Russian and English, and icons. */
async function sharedResources(signal: AbortSignal): Promise<string[]> {
  const descriptions = [mapStyleUrl(false), mapStyleUrl(true), PLANET_URL];
  const style = (await (await fetchMapResource(descriptions[0], signal)).json()) as {
    sprite: string;
    glyphs: string;
  };
  const icons = ['', '@2x'].flatMap((scale) => [`${scale}.json`, `${scale}.png`]);
  const fonts = ['Noto Sans Regular', 'Noto Sans Bold', 'Noto Sans Italic'];
  const ranges = ['0-255', '256-511', '512-767', '1024-1279', '8192-8447'];
  return [
    ...descriptions,
    ...icons.map((suffix) => style.sprite + suffix),
    ...fonts.flatMap((font) =>
      ranges.map((range) =>
        style.glyphs.replace('{fontstack}', encodeURIComponent(font)).replace('{range}', range)
      )
    ),
  ];
}

export interface DownloadProgress {
  completed: number;
  required: number;
  bytes: number;
}

/**
 * Stores the area on the device. What an interrupted download already stored is not fetched again,
 * so calling this once more continues it. Rejects when the network or the storage gives out.
 */
export async function downloadArea(
  area: { bounds: GeoBounds; maxZoom: number },
  signal: AbortSignal,
  onProgress: (progress: DownloadProgress) => void
): Promise<void> {
  if (!canStore()) throw new Error('This browser cannot store the map');
  void navigator.storage?.persist?.();
  const cache = await caches.open(CACHE_NAME);
  const index = (await (await fetchMapResource(PLANET_URL, signal)).json()) as { tiles: string[] };
  const shared = await sharedResources(signal);
  const tiles = downloadedTiles(area.bounds, area.maxZoom).map(([z, x, y]) =>
    index.tiles[0].replace('{z}', `${z}`).replace('{x}', `${x}`).replace('{y}', `${y}`)
  );
  const urls = [...shared, ...tiles];
  const progress = { completed: 0, required: urls.length, bytes: 0 };
  let next = 0;

  const worker = async () => {
    while (next < urls.length) {
      signal.throwIfAborted();
      const url = urls[next++];
      const key = mapCacheKey(url);
      const existing = isDescription(url) ? undefined : await cache.match(key);
      let body = existing && (await existing.arrayBuffer());
      if (!body) {
        const response = await fetch(url, { signal });
        // An area without any map data has no tile; it is stored as an empty one.
        if (!response.ok && response.status !== 404) throw new Error(`HTTP ${response.status}`);
        body = response.ok ? await response.arrayBuffer() : new ArrayBuffer(0);
        const type = response.headers.get('Content-Type') ?? 'application/octet-stream';
        await cache.put(key, new Response(body, { headers: { 'Content-Type': type } }));
      }
      progress.completed += 1;
      progress.bytes += body.byteLength;
      onProgress({ ...progress });
    }
  };
  await Promise.all(Array.from({ length: PARALLEL_REQUESTS }, worker));
}

/** Removes the tiles of an area, except those another saved area still needs. */
export async function removeArea(
  area: { bounds: GeoBounds; maxZoom: number },
  remaining: { bounds: GeoBounds; maxZoom: number }[]
): Promise<void> {
  if (!canStore()) return;
  if (remaining.length === 0) {
    await caches.delete(CACHE_NAME);
    return;
  }
  const kept = new Set(remaining.flatMap((a) => downloadedTiles(a.bounds, a.maxZoom).map(tileKey)));
  const cache = await caches.open(CACHE_NAME);
  for (const key of downloadedTiles(area.bounds, area.maxZoom).map(tileKey)) {
    if (!kept.has(key)) await cache.delete(key);
  }
}
