import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hazardsAlong } from '../data/directionsApi';
import { GisRegistryItem } from '../types/gis';
import { GeoUtils, allGeometryPoints, geometryParts, representativePoint } from './geoUtils';
import { OfflineTileEstimator, downloadedTiles } from './offlineMapManager';

test('an offline area holds every tile from the whole world to its detail level', () => {
  const tashkent = { northLat: 41.35, southLat: 41.25, westLon: 69.2, eastLon: 69.3 };
  const tiles = downloadedTiles(tashkent, 12);
  assert.equal(tiles.length, OfflineTileEstimator.estimateTileCount(tashkent, 12));
  assert.deepEqual(tiles[0], [0, 0, 0]);
  assert.ok(tiles.some(([z, x, y]) => z === 12 && x === 2836 && y === 1530), JSON.stringify(tiles.slice(-6)));
});

test('geometries of several parts are read with all their parts', () => {
  const lines = GeoUtils.parseGeoJson(
    '{"type":"MultiLineString","coordinates":[[[69,41],[69.1,41]],[[69.1,41],[69.1,41.2]]]}'
  )!;
  assert.equal(geometryParts(lines).length, 2);
  assert.equal(allGeometryPoints(lines).length, 4);
  const ring = [[69, 41], [69.1, 41], [69.1, 41.1], [69, 41]];
  const areas = GeoUtils.parseGeoJson(JSON.stringify({ type: 'MultiPolygon', coordinates: [[ring], [ring]] }))!;
  assert.deepEqual(geometryParts(areas).map((part) => part.type), ['Polygon', 'Polygon']);
  assert.ok(representativePoint(areas).lat > 41);
  assert.equal(GeoUtils.parseGeoJson('{"type":"MultiLineString","coordinates":[]}'), null);
});

test('only objects out of order beside the road are warned about', () => {
  const marker = (id: string, lat: number, operationalStatus: string) =>
    ({ id, operationalStatus, markerCoordinate: { lat, lon: 69.05 } }) as GisRegistryItem;
  const road = [{ lat: 41, lon: 69 }, { lat: 41, lon: 69.1 }];
  const found = hazardsAlong(
    road,
    [
      marker('near', 41.001, 'faulty'),
      marker('fine', 41.001, 'working'),
      marker('far', 41.01, 'faulty'),
      marker('goal', 41, 'faulty'),
    ],
    'goal'
  );
  assert.deepEqual(found.map((m) => m.id), ['near']);
});
