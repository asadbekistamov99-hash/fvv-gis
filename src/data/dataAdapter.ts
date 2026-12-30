import { StoreSnapshot, loadStore, saveStore } from './repository';
import { StorageBackendKind, loadSnapshotAsync, saveSnapshotAsync } from './indexedDbStorage';

/**
 * Clean service/repository abstraction so the frontend can run on DemoDataAdapter
 * offline today and swap to ApiDataAdapter when a real backend is connected.
 */
export interface FvvDataAdapter {
  readonly mode: 'demo' | 'api';
  readonly label: string;
  loadSnapshot(): Promise<{
    snapshot: StoreSnapshot;
    backend: StorageBackendKind;
    migratedFromLocalStorage: boolean;
  }>;
  saveSnapshot(snapshot: StoreSnapshot): Promise<StorageBackendKind>;
}

export const DemoDataAdapter: FvvDataAdapter = {
  mode: 'demo',
  label: 'DEMO (IndexedDB + local fallback)',

  async loadSnapshot() {
    const res = await loadSnapshotAsync<Partial<StoreSnapshot>>();
    if (res.data) {
      return {
        snapshot: loadStore(res.data),
        backend: res.backend,
        migratedFromLocalStorage: res.migratedFromLocalStorage,
      };
    }
    const fresh = loadStore();
    await saveSnapshotAsync(fresh);
    return {
      snapshot: fresh,
      backend: res.backend,
      migratedFromLocalStorage: false,
    };
  },

  async saveSnapshot(snapshot: StoreSnapshot) {
    saveStore(snapshot);
    return saveSnapshotAsync(snapshot);
  },
};

/**
 * Production API adapter skeleton.
 * Configure VITE_API_BASE_URL when connecting to a real FastAPI/Node backend.
 */
export function createApiDataAdapter(baseUrl: string): FvvDataAdapter {
  return {
    mode: 'api',
    label: `API (${baseUrl})`,
    async loadSnapshot() {
      const response = await fetch(`${baseUrl.replace(/\/$/, '')}/v1/bootstrap`, {
        credentials: 'include',
      });
      if (!response.ok) {
        throw new Error(`API bootstrap failed (${response.status})`);
      }
      const data = (await response.json()) as Partial<StoreSnapshot>;
      return {
        snapshot: loadStore(data),
        backend: 'memory',
        migratedFromLocalStorage: false,
      };
    },
    async saveSnapshot(snapshot: StoreSnapshot) {
      await fetch(`${baseUrl.replace(/\/$/, '')}/v1/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(snapshot),
      });
      return 'memory';
    },
  };
}

export function getDataAdapter(): FvvDataAdapter {
  const apiUrl =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim()
      : undefined;
  if (apiUrl) {
    return createApiDataAdapter(apiUrl);
  }
  return DemoDataAdapter;
}
