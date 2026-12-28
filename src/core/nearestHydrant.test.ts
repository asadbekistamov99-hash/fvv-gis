import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GisRegistryItem } from '../types/gis';
import { findHydrants, rankByRoad } from './nearestHydrant';

const fire = { lat: 41.3, lon: 69.2 };
const marker = (id: string, north: number, over: Partial<GisRegistryItem> = {}) =>
  ({
    id,
    categoryId: 'fire_hydrant',
    operationalStatus: 'working',
    lifecycle: 'published',
    markerCoordinate: { lat: fire.lat + north, lon: fire.lon },
    ...over,
  }) as GisRegistryItem;

test('only working hydrants are offered, and closer broken ones are named', () => {
  const { options, skipped } = findHydrants(fire, [
    marker('far', 0.02),
    marker('near', 0.005),
    marker('broken', 0.001, { operationalStatus: 'faulty' }),
    marker('broken-far', 0.01, { operationalStatus: 'faulty' }),
    marker('gone', 0.001, { lifecycle: 'archived' }),
    marker('pump', 0.001, { categoryId: 'pumping_station' }),
  ]);
  assert.deepEqual(options.map((o) => o.marker.id), ['near', 'far']);
  assert.deepEqual(skipped.map((m) => m.id), ['broken']);
});

test('the shortest road wins over the shortest straight line', () => {
  const { options } = findHydrants(fire, [
    marker('across-river', 0.001),
    marker('no-road-far', 0.004),
    marker('no-road-near', 0.002),
    marker('same-street', 0.005),
  ]);
  const roads: Record<string, number> = { 'across-river': 5000, 'same-street': 600 };
  const ranked = rankByRoad(
    options,
    options.map(({ marker: { id } }) => (roads[id] ? { distanceM: roads[id], durationS: 60 } : null))
  );
  assert.deepEqual(
    ranked.map((o) => o.marker.id),
    ['same-street', 'across-river', 'no-road-near', 'no-road-far']
  );
});

test('at most ten hydrants are measured', () => {
  const many = Array.from({ length: 30 }, (_, i) => marker(`h${i}`, 0.001 * (i + 1)));
  assert.equal(findHydrants(fire, many).options.length, 10);
});
