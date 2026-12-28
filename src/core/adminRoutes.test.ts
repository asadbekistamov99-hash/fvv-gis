import test from 'node:test';
import assert from 'node:assert/strict';
import { AppRoute } from '../types/gis';
import { stripAdminRoutes } from './adminRoutes';

test('stripAdminRoutes removes admin routes from history and falls back to home', () => {
  const history: AppRoute[] = [{ name: 'home' }, { name: 'map' }, { name: 'admin' }];
  assert.deepEqual(stripAdminRoutes(history), [{ name: 'home' }, { name: 'map' }]);

  const onlyAdmin: AppRoute[] = [{ name: 'admin' }];
  assert.deepEqual(stripAdminRoutes(onlyAdmin), [{ name: 'home' }]);
});
