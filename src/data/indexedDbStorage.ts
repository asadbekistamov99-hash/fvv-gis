const DB_NAME = 'fvv_gis_idb_v2';
const STORE_NAME = 'snapshots';
const SNAPSHOT_KEY = 'main';
const LEGACY_LOCAL_STORAGE_KEY = 'fvv_gis_db_v1';

export type StorageBackendKind = 'indexeddb' | 'localstorage' | 'memory';

export interface StorageLoadResult<T> {
  data: T | null;
  backend: StorageBackendKind;
  migratedFromLocalStorage: boolean;
}

const memoryFallback = new Map<string, string>();

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(key);
    req.onsuccess = () => {
      resolve((req.result as T | undefined) ?? null);
    };
    req.onerror = () => reject(req.error ?? new Error('IndexedDB get failed'));
    tx.oncomplete = () => db.close();
  });
}

async function idbSet<T>(key: string, value: T): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.put(value, key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error ?? new Error('IndexedDB put failed'));
    tx.oncomplete = () => db.close();
  });
}

export async function loadSnapshotAsync<T>(): Promise<StorageLoadResult<T>> {
  // 1. Try IndexedDB first
  if (hasIndexedDb()) {
    try {
      const existing = await idbGet<T>(SNAPSHOT_KEY);
      if (existing) {
        return { data: existing, backend: 'indexeddb', migratedFromLocalStorage: false };
      }

      // Migrate legacy localStorage snapshot into IndexedDB if present
      if (typeof localStorage !== 'undefined') {
        const legacyRaw = localStorage.getItem(LEGACY_LOCAL_STORAGE_KEY);
        if (legacyRaw) {
          const parsed = JSON.parse(legacyRaw) as T;
          await idbSet(SNAPSHOT_KEY, parsed);
          return { data: parsed, backend: 'indexeddb', migratedFromLocalStorage: true };
        }
      }
      return { data: null, backend: 'indexeddb', migratedFromLocalStorage: false };
    } catch {
      // Fall through to localStorage
    }
  }

  // 2. Fallback to localStorage
  if (typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(LEGACY_LOCAL_STORAGE_KEY);
      if (raw) {
        return {
          data: JSON.parse(raw) as T,
          backend: 'localstorage',
          migratedFromLocalStorage: false,
        };
      }
      return { data: null, backend: 'localstorage', migratedFromLocalStorage: false };
    } catch {
      // Fall through to memory
    }
  }

  // 3. In-memory fallback (e.g., restricted environments)
  const mem = memoryFallback.get(SNAPSHOT_KEY);
  return {
    data: mem ? (JSON.parse(mem) as T) : null,
    backend: 'memory',
    migratedFromLocalStorage: false,
  };
}

export async function saveSnapshotAsync<T>(data: T): Promise<StorageBackendKind> {
  // Keep lightweight localStorage mirror for instant sync boot fallback
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(LEGACY_LOCAL_STORAGE_KEY, JSON.stringify(data));
    } catch {
      // Ignore localStorage quota overflow — IndexedDB handles larger payloads
    }
  }

  if (hasIndexedDb()) {
    try {
      await idbSet(SNAPSHOT_KEY, data);
      return 'indexeddb';
    } catch {
      // Fall through
    }
  }

  if (typeof localStorage !== 'undefined') {
    return 'localstorage';
  }

  memoryFallback.set(SNAPSHOT_KEY, JSON.stringify(data));
  return 'memory';
}
