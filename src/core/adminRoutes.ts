import { AppRoute } from '../types/gis';

/**
 * Removes any 'admin' route entries from normal app navigation history so pressing Back
 * after closing the Admin Panel can never revisit it.
 */
export function stripAdminRoutes(history: AppRoute[]): AppRoute[] {
  const filtered = history.filter((route) => route.name !== 'admin');
  return filtered.length > 0 ? filtered : [{ name: 'home' }];
}
