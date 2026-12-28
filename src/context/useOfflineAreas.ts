import { useCallback, useEffect, useRef } from 'react';
import { L10n } from '../core/localization';
import { OfflineAreaRecord, OfflineTileEstimator } from '../core/offlineMapManager';
import { DownloadProgress, downloadArea, removeArea } from '../core/offlineTiles';
import { StoreSnapshot } from '../data/repository';
import { AppLocale, GeoBounds } from '../types/gis';

const PROGRESS_INTERVAL_MS = 500;

/** The saved map areas and the downloads that fill them. A download stopped by a reload goes on by itself. */
export function useOfflineAreas(
  areas: OfflineAreaRecord[],
  locale: AppLocale,
  updateStore: (change: (prev: StoreSnapshot) => StoreSnapshot) => unknown,
  setMessage: (message: string) => void
) {
  const downloads = useRef(new Map<number, AbortController>());

  const patchArea = useCallback(
    (id: number, patch: Partial<OfflineAreaRecord>) =>
      updateStore((prev) => ({
        ...prev,
        offlineAreas: prev.offlineAreas.map((a) => (a.id === id ? { ...a, ...patch } : a)),
      })),
    [updateStore]
  );

  useEffect(() => {
    const running = downloads.current;
    for (const area of areas) {
      if (!area.isActive || area.isComplete || running.has(area.id)) continue;
      const controller = new AbortController();
      running.set(area.id, controller);
      let latest: DownloadProgress | null = null;
      let savedAt = 0;
      const counts = () =>
        latest && {
          completedResources: latest.completed,
          requiredResources: latest.required,
          completedBytes: latest.bytes,
        };
      downloadArea(area, controller.signal, (progress) => {
        latest = progress;
        if (Date.now() - savedAt < PROGRESS_INTERVAL_MS || controller.signal.aborted) return;
        savedAt = Date.now();
        patchArea(area.id, counts()!);
      })
        .then(() => {
          patchArea(area.id, { ...counts(), isComplete: true, isActive: false, errorMessage: null });
          setMessage(`${area.name} · ${L10n.text(locale, 'downloadCompletedMsg')}`);
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          controller.abort();
          const full = error instanceof DOMException && error.name === 'QuotaExceededError';
          const text = L10n.text(locale, full ? 'downloadStorageFullMsg' : 'downloadInterruptedMsg');
          patchArea(area.id, { ...counts(), isActive: false, errorMessage: text });
          setMessage(`${area.name} · ${text}`);
        })
        .finally(() => {
          if (running.get(area.id) === controller) running.delete(area.id);
        });
    }
  }, [areas, locale, patchArea, setMessage]);

  const stop = (id: number) => {
    downloads.current.get(id)?.abort();
    downloads.current.delete(id);
  };

  const startOfflineAreaDownload = useCallback(
    (params: { name: string; bounds: GeoBounds; minZoom: number; maxZoom: number }) =>
      updateStore((prev) => ({
        ...prev,
        nextOfflineAreaId: prev.nextOfflineAreaId + 1,
        offlineAreas: [
          {
            ...params,
            id: prev.nextOfflineAreaId,
            completedResources: 0,
            requiredResources: OfflineTileEstimator.estimateTileCount(params.bounds, params.maxZoom),
            completedBytes: 0,
            isComplete: false,
            isActive: true,
            errorMessage: null,
            isStored: true,
          },
          ...prev.offlineAreas,
        ],
      })),
    [updateStore]
  );

  const toggleOfflineAreaPauseResume = useCallback(
    (id: number) => {
      const area = areas.find((a) => a.id === id);
      if (!area || area.isComplete) return;
      if (area.isActive) stop(id);
      patchArea(id, { isActive: !area.isActive, errorMessage: null });
    },
    [areas, patchArea]
  );

  const deleteOfflineArea = useCallback(
    async (id: number, onDeleted: () => void) => {
      const area = areas.find((a) => a.id === id);
      if (!area) return;
      stop(id);
      const remaining = areas.filter((a) => a.id !== id);
      updateStore((prev) => ({
        ...prev,
        offlineAreas: prev.offlineAreas.filter((a) => a.id !== id),
      }));
      await removeArea(area, remaining).catch(() => undefined);
      onDeleted();
    },
    [areas, updateStore]
  );

  return { startOfflineAreaDownload, toggleOfflineAreaPauseResume, deleteOfflineArea };
}
