import { useEffect, useMemo, useState } from 'react';
import { ServerFile, loadFiles } from '../data/filesApi';
import { loadInspections } from '../data/fieldworkApi';
import { queuedFileId, queuedInspections } from '../data/repository';
import { InspectionEntity, isIncident } from '../types/gis';
import { useApp } from './AppContext';

interface LoadedRecords {
  objectId: string;
  inspections: InspectionEntity[];
  files: ServerFile[];
}

/**
 * The inspections and files of an object: those waiting to be sent, then those on the server.
 * Without a connection the inspections come from the offline copy, and `files` is null.
 */
export function useObjectRecords(objectId: string) {
  const { state, registrySession, savedInspections, syncQueue, queuedFiles: allQueuedFiles } = useApp();
  const [loaded, setLoaded] = useState<LoadedRecords | null>(null);
  const operations = useMemo(
    () => syncQueue.filter((op) => op.objectId === objectId),
    [objectId, syncQueue]
  );
  const isOnServer =
    objectId !== '' &&
    !isIncident(objectId) &&
    !operations.some((op) => op.entityType === 'infrastructure' && op.action === 'create');
  const canLoad = isOnServer && state.isLeaseValid && !state.isEffectiveOffline;
  // A shorter queue means that the server has received something.
  const queueLength = operations.length;

  useEffect(() => {
    if (!canLoad) return;
    let isCurrent = true;
    Promise.all([
      loadInspections(registrySession, objectId),
      loadFiles(registrySession, { object_id: objectId }),
    ])
      .then(([inspections, files]) => {
        if (isCurrent) setLoaded({ objectId, inspections, files });
      })
      // The offline copy stays in use.
      .catch(() => undefined);
    return () => {
      isCurrent = false;
    };
  }, [canLoad, objectId, queueLength, registrySession]);

  const records = canLoad && loaded?.objectId === objectId ? loaded : null;
  const saved = records?.inspections ?? savedInspections.filter((i) => i.objectId === objectId);
  const fileIds = new Set(operations.map(queuedFileId));
  return {
    inspections: [
      ...(state.account ? queuedInspections(syncQueue, objectId, state.account) : []),
      ...saved,
    ],
    queuedFiles: allQueuedFiles.filter((file) => fileIds.has(file.id)),
    files: records?.files ?? null,
  };
}
