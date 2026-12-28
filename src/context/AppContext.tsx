import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  AppLocale,
  ApprovedRouteEntity,
  CategoryEntity,
  CitizenReportEntity,
  GeoBounds,
  GeoPoint,
  GisRegistryItem,
  InfrastructureObjectEntity,
  InspectionEntity,
  NotificationEntity,
  ObjectAttachmentEntity,
  RegionEntity,
  SyncOperationEntity,
  UserAccountEntity,
  isAccountAdmin,
  isAccountEmployee,
  isIncident,
  isOwnOperation,
  isNotificationVisibleTo,
} from '../types/gis';
import { toGisRegistryItem } from '../core/geoUtils';
import { reportNumber, toIncident } from '../core/reports';
import { AuthSession, adminSession, userSession } from '../core/authSession';
import { ApiError } from '../core/apiClient';
import { L10n, apiErrorText } from '../core/localization';
import { OfflineAreaRecord, OfflineTileEstimator } from '../core/offlineMapManager';
import {
  approveAndPublish,
  loadPublicObjects,
  loadRegistry,
  pushEdit,
  returnForCorrection,
  submitForReview,
} from '../data/registryApi';
import {
  loadManagedReports,
  loadMyReports,
  loadNotifications,
  markNotificationRead as sendNotificationRead,
  sendReport,
  updateReport,
} from '../data/reportsApi';
import { uploadFile } from '../data/filesApi';
import {
  decideRoute,
  loadInspections,
  loadRoutes,
  requestRoute as sendRouteRequest,
  sendInspection,
} from '../data/fieldworkApi';
import {
  InspectionParams,
  ObjectEditParams,
  ReportParams,
  Repository,
  StoreSnapshot,
  findObjectWithQueuedEdits,
  isReportOperation,
  loadStore,
  nextQueuedEdit,
  nextQueuedReport,
  queuedFileId,
  queuedReports,
  saveStore,
} from '../data/repository';

/** How often unsent work is tried again and new notifications are looked for while online. */
const POLL_INTERVAL_MS = 60_000;
const NO_OBJECTS: InfrastructureObjectEntity[] = [];
const NO_REPORTS: CitizenReportEntity[] = [];
const NO_ROUTES: ApprovedRouteEntity[] = [];
const NO_INSPECTIONS: InspectionEntity[] = [];

export type SaveObjectResult =
  | { status: 'saved' | 'queued' | 'conflict'; objectId: string }
  /** The server refused the values; the edit is queued under `objectId` until it is corrected. */
  | { status: 'refused'; objectId: string };

interface PushReport {
  pushed: number;
  saved: Map<string, InfrastructureObjectEntity>;
  refused: Map<string, { error: ApiError; serverVersion: number | null }>;
  /** Why the rest of the queue was not sent. */
  error: unknown;
}

interface ReportPushResult {
  sent: Map<string, CitizenReportEntity>;
  refused: Map<string, ApiError>;
  photosRefused: number;
  /** Why the rest of the queue was not sent. */
  error: unknown;
}

/** Runs the given requests one at a time, so a slow list cannot overwrite a newer saved record. */
function useSerialQueue() {
  const lastRef = useRef<Promise<unknown>>(Promise.resolve());
  return useCallback(<T,>(run: () => Promise<T>): Promise<T> => {
    const result = lastRef.current.then(run);
    lastRef.current = result.catch(() => undefined);
    return result;
  }, []);
}

/** The session whose registry is in use. Read at call time: it can change while a request is running. */
function employeeSession(): AuthSession | null {
  if (isAccountAdmin(adminSession.getAccount())) return adminSession;
  return isAccountEmployee(userSession.getAccount()) ? userSession : null;
}

export interface MainUiState {
  initializing: boolean;
  locale: AppLocale;
  darkTheme: boolean;
  account: UserAccountEntity | null;
  offlineMode: boolean;
  isNetworkConnected: boolean;
  isEffectiveOffline: boolean;
  isEmployee: boolean;
  leaseExpiresAtMs: number;
  lastSyncAtMs: number;
  currentTimeMs: number;
  isLeaseValid: boolean;
  leaseRemainingMinutes: number;
  syncing: boolean;
  message: string | null;
}

interface AppContextValue {
  state: MainUiState;
  regions: RegionEntity[];
  categories: CategoryEntity[];
  allObjects: InfrastructureObjectEntity[];
  mapMarkers: GisRegistryItem[];
  /** The user's own reports, with those not sent yet first. */
  myReports: CitizenReportEntity[];
  /** What the admin panel may triage. */
  managedReports: CitizenReportEntity[];
  approvedRoutes: ApprovedRouteEntity[];
  /** The session that `allObjects` and their records belong to. */
  registrySession: AuthSession;
  /** Offline copy of the latest inspections. */
  savedInspections: InspectionEntity[];
  /** Files waiting to be uploaded, of every account on this device. */
  queuedFiles: ObjectAttachmentEntity[];
  syncQueue: SyncOperationEntity[];
  notifications: NotificationEntity[];
  savedOfflineAreas: OfflineAreaRecord[];
  creatingOfflineArea: boolean;
  adminUnlocked: boolean;

  clearMessage: () => void;
  showMessage: (msg: string) => void;
  setLocale: (locale: AppLocale) => void;
  setDarkTheme: (dark: boolean) => void;
  setOfflineMode: (offline: boolean) => void;
  renewLease: () => void;
  expireLeaseForTesting: () => void;

  /** Loads what an employee needs right after signing in: the registry and the operational grant. */
  completeSignIn: () => Promise<void>;
  updateProfileName: (newName: string) => void;
  logout: (onDone: () => void) => void;
  deleteAccount: (onDone: () => void) => void;

  getDraft: (draftId: string) => string | null;
  saveDraft: (draftId: string, payloadJson: string) => void;
  /** Null when nothing was stored; the reason has then been shown. */
  saveInfrastructureObject: (params: ObjectEditParams) => Promise<SaveObjectResult | null>;
  submitObjectForReview: (objectId: string) => void;
  approveObject: (objectId: string) => void;
  returnObject: (objectId: string, reason: string) => void;
  /** False when the inspection was not accepted; the reason has then been shown. */
  addInspection: (params: InspectionParams) => Promise<boolean>;

  /** Null when the report was not accepted; the reason has then been shown. */
  submitReport: (
    params: ReportParams
  ) => Promise<{ status: 'sent' | 'queued'; reportId: string } | null>;

  /** False when no route could be made; the reason has then been shown. */
  requestRoute: (objectId: string, origin: GeoPoint) => Promise<boolean>;
  approveRoute: (routeId: string) => void;
  withdrawRoute: (routeId: string) => void;

  synchronize: () => void;
  resolveConflictAcceptServer: (operationId: string) => void;
  resolveConflictRetryLocal: (operationId: string) => void;
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: () => void;

  getObjectById: (id: string) => InfrastructureObjectEntity | null;

  startOfflineAreaDownload: (params: {
    name: string;
    bounds: GeoBounds;
    minZoom: number;
    maxZoom: number;
    onComplete: (area: OfflineAreaRecord) => void;
  }) => void;
  toggleOfflineAreaPauseResume: (areaId: number) => void;
  deleteOfflineArea: (areaId: number, onDeleted: () => void) => void;

  lockAdminPanel: () => void;
  updateCitizenReportStatus: (reportId: string, status: string, resolution: string | null) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [store, setStore] = useState<StoreSnapshot>(loadStore);
  const userAccount = useSyncExternalStore(userSession.subscribe, userSession.getAccount);
  const adminAccount = useSyncExternalStore(adminSession.subscribe, adminSession.getAccount);
  const adminUnlocked = isAccountAdmin(adminAccount);
  const account = adminUnlocked ? adminAccount : userAccount;
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [isNetworkConnected, setIsNetworkConnected] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [syncing, setSyncing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [creatingOfflineArea, setCreatingOfflineArea] = useState(false);

  const persistStoreSafely = useCallback((snapshot: StoreSnapshot): boolean => {
    const saved = saveStore(snapshot);
    if (!saved) {
      // Deferred: this can run inside a state updater, and must win over the caller's success toast.
      queueMicrotask(() =>
        setMessage(L10n.text(snapshot.preferences.locale, 'storageFullMsg'))
      );
    }
    return saved;
  }, []);

  /** The latest snapshot, for code that continues after waiting for the server. */
  const storeRef = useRef(store);

  /** Returns false when the browser refused to store the change, which then lasts until reload. */
  const updateStore = useCallback(
    (updater: (prev: StoreSnapshot) => StoreSnapshot): boolean => {
      const next = updater(storeRef.current);
      if (next === storeRef.current) return true;
      storeRef.current = next;
      setStore(next);
      return persistStoreSafely(next);
    },
    [persistStoreSafely]
  );

  // The admin's registry can be wider than the user's, so like the admin session it is never stored.
  const [adminObjects, setAdminObjects] = useState(NO_OBJECTS);
  const adminObjectsRef = useRef(adminObjects);
  const [adminRoutes, setAdminRoutes] = useState(NO_ROUTES);
  const [managedReports, setManagedReports] = useState(NO_REPORTS);

  const currentObjects = useCallback(
    (session: AuthSession): InfrastructureObjectEntity[] => {
      if (session === adminSession) return adminObjectsRef.current;
      const { infrastructure, registryOwnerId } = storeRef.current;
      return registryOwnerId === session.getAccount()?.id ? infrastructure : NO_OBJECTS;
    },
    []
  );

  const replaceObjects = useCallback(
    (session: AuthSession, ownerId: string, objects: InfrastructureObjectEntity[]) => {
      // The answer may arrive after its user has signed out.
      if (session.getAccount()?.id !== ownerId) return;
      if (session === adminSession) {
        adminObjectsRef.current = objects;
        setAdminObjects(objects);
      } else {
        updateStore((prev) => ({ ...prev, infrastructure: objects, registryOwnerId: ownerId }));
      }
    },
    [updateStore]
  );

  const mergeObject = useCallback(
    (session: AuthSession, ownerId: string, object: InfrastructureObjectEntity) =>
      replaceObjects(session, ownerId, [
        object,
        ...currentObjects(session).filter((o) => o.id !== object.id),
      ]),
    [currentObjects, replaceObjects]
  );

  const replaceRoutes = useCallback(
    (
      session: AuthSession,
      ownerId: string,
      update: (prev: ApprovedRouteEntity[]) => ApprovedRouteEntity[]
    ) => {
      if (session.getAccount()?.id !== ownerId) return;
      if (session === adminSession) {
        setAdminRoutes(update);
      } else {
        // Like the inspections, the routes share the registry copy's owner.
        updateStore((prev) =>
          prev.registryOwnerId === ownerId ? { ...prev, routes: update(prev.routes) } : prev
        );
      }
    },
    [updateStore]
  );

  const exclusively = useSerialQueue();
  const oneReportRequest = useSerialQueue();

  // Sync dark theme class & html lang attribute
  useEffect(() => {
    const root = document.documentElement;
    if (store.preferences.darkTheme) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    root.lang = store.preferences.locale;
  }, [store.preferences.darkTheme, store.preferences.locale]);

  // 5-second lease ticker
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 5000);
    return () => window.clearInterval(id);
  }, []);

  // Browser online/offline listeners
  useEffect(() => {
    const handleOnline = () => setIsNetworkConnected(true);
    const handleOffline = () => setIsNetworkConnected(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    const onExpired = () => setMessage(L10n.text(store.preferences.locale, 'sessionEndedMsg'));
    userSession.onExpired = onExpired;
    adminSession.onExpired = onExpired;
  }, [store.preferences.locale]);

  // The remembered account is only a cache for offline use: confirm it, and its role, when online.
  useEffect(() => {
    if (!isNetworkConnected || !userSession.getAccount()) return;
    // Unreachable keeps the cached account; a rejected session reports itself through onExpired.
    userSession.refresh().catch(() => undefined);
  }, [isNetworkConnected]);

  useEffect(() => {
    if (userAccount) updateStore((prev) => Repository.adoptLocalRecords(prev, userAccount));
  }, [userAccount, updateStore]);

  // The offline registry copy leaves the device with its owner's session or employee rights.
  const registryOwnerId = isAccountEmployee(userAccount) ? userAccount?.id ?? null : null;
  useEffect(() => {
    updateStore((prev) =>
      prev.registryOwnerId === null || prev.registryOwnerId === registryOwnerId
        ? prev
        : { ...prev, infrastructure: [], inspections: [], routes: [], registryOwnerId: null }
    );
  }, [registryOwnerId, updateStore]);

  // So do the user's own reports and notifications.
  const personalOwnerId = userAccount?.id ?? null;
  useEffect(() => {
    updateStore((prev) =>
      prev.personalOwnerId === personalOwnerId
        ? prev
        : { ...prev, reports: [], inbox: [], personalOwnerId }
    );
  }, [personalOwnerId, updateStore]);

  useEffect(() => {
    if (adminUnlocked) return;
    adminObjectsRef.current = NO_OBJECTS;
    setAdminObjects(NO_OBJECTS);
    setAdminRoutes(NO_ROUTES);
    setManagedReports(NO_REPORTS);
  }, [adminUnlocked]);

  const isEmployee = isAccountEmployee(account);
  // The admin panel works online only, where the server checks every request itself.
  const isLeaseValid = isEmployee && (adminUnlocked || store.preferences.leaseExpiresAtMs > nowMs);
  const leaseRemainingMinutes = !isLeaseValid
    ? 0
    : Math.max(1, Math.floor((store.preferences.leaseExpiresAtMs - nowMs) / 60_000));
  const isEffectiveOffline = store.preferences.offlineMode || !isNetworkConnected;

  const state: MainUiState = useMemo(
    () => ({
      initializing: false,
      locale: store.preferences.locale,
      darkTheme: store.preferences.darkTheme,
      account,
      offlineMode: store.preferences.offlineMode,
      isNetworkConnected,
      isEffectiveOffline,
      isEmployee,
      leaseExpiresAtMs: store.preferences.leaseExpiresAtMs,
      lastSyncAtMs: store.preferences.lastSyncAtMs,
      currentTimeMs: nowMs,
      isLeaseValid,
      leaseRemainingMinutes,
      syncing,
      message,
    }),
    [
      store.preferences,
      account,
      isNetworkConnected,
      isEffectiveOffline,
      isEmployee,
      nowMs,
      isLeaseValid,
      leaseRemainingMinutes,
      syncing,
      message,
    ]
  );

  // Simulate progressive tile downloads for active offline regions
  useEffect(() => {
    const hasActive = store.offlineAreas.some((a) => a.isActive && !a.isComplete);
    if (!hasActive) return;
    const timer = window.setInterval(() => {
      const completedNames: OfflineAreaRecord[] = [];
      updateStore((prev) => {
        const updatedAreas = prev.offlineAreas.map((area) => {
          if (!area.isActive || area.isComplete) return area;
          const step = Math.max(1, Math.ceil(area.requiredResources / 6));
          const nextCompleted = Math.min(area.requiredResources, area.completedResources + step);
          const done = nextCompleted >= area.requiredResources;
          const updated: OfflineAreaRecord = {
            ...area,
            completedResources: nextCompleted,
            completedBytes: OfflineTileEstimator.estimateBytes(nextCompleted),
            isComplete: done,
            isActive: !done,
          };
          if (done) completedNames.push(updated);
          return updated;
        });
        return { ...prev, offlineAreas: updatedAreas };
      });
      if (completedNames.length > 0) {
        const first = completedNames[0];
        setMessage(`${first.name} · ${L10n.text(store.preferences.locale, 'downloadCompletedMsg')}`);
      }
    }, 450);
    return () => window.clearInterval(timer);
  }, [store.offlineAreas, store.preferences.locale, updateStore]);

  const registryObjects = adminUnlocked
    ? adminObjects
    : store.registryOwnerId === registryOwnerId
      ? store.infrastructure
      : NO_OBJECTS;
  const allObjects = isLeaseValid ? registryObjects : NO_OBJECTS;
  const isOwnCopy = isLeaseValid && !adminUnlocked && store.registryOwnerId === registryOwnerId;
  const savedInspections = isOwnCopy ? store.inspections : NO_INSPECTIONS;

  const knownRoutes = adminUnlocked ? adminRoutes : isOwnCopy ? store.routes : NO_ROUTES;
  const approvedRoutes = useMemo(
    () =>
      knownRoutes.map((r) =>
        r.status === 'approved' && (r.expiresAtEpochMs ?? 0) <= nowMs ? { ...r, status: 'expired' } : r
      ),
    [knownRoutes, nowMs]
  );

  const personalReports =
    userAccount && store.personalOwnerId === userAccount.id ? store.reports : NO_REPORTS;
  const incidents = useMemo(
    () => (adminUnlocked ? managedReports : personalReports).map(toIncident).filter((o) => o !== null),
    [adminUnlocked, managedReports, personalReports]
  );

  const mapMarkers = useMemo(() => {
    const visible = isLeaseValid ? [...incidents, ...allObjects] : store.publicObjects;
    const regionsById = new Map(store.regions.map((r) => [r.id, r]));
    const categoriesById = new Map(store.categories.map((c) => [c.id, c]));
    return visible
      .map((obj) => toGisRegistryItem(obj, regionsById, categoriesById, store.preferences.locale))
      .filter((item): item is GisRegistryItem => item !== null);
  }, [isLeaseValid, allObjects, incidents, store.publicObjects, store.regions, store.categories, store.preferences.locale]);

  const myReports = useMemo(() => {
    if (!userAccount) return NO_REPORTS;
    return [...queuedReports(store.syncQueue, userAccount), ...personalReports];
  }, [personalReports, store.syncQueue, userAccount]);

  const clearMessage = useCallback(() => setMessage(null), []);
  const showMessage = useCallback((msg: string) => setMessage(msg), []);

  const setLocale = useCallback(
    (locale: AppLocale) => {
      updateStore((prev) => ({
        ...prev,
        preferences: { ...prev.preferences, locale },
      }));
    },
    [updateStore]
  );

  const setDarkTheme = useCallback(
    (darkTheme: boolean) => {
      updateStore((prev) => ({
        ...prev,
        preferences: { ...prev.preferences, darkTheme },
      }));
    },
    [updateStore]
  );

  const setOfflineMode = useCallback(
    (offlineMode: boolean) => {
      updateStore((prev) => ({
        ...prev,
        preferences: { ...prev.preferences, offlineMode },
      }));
    },
    [updateStore]
  );

  const refreshPublicObjects = useCallback(async () => {
    const publicObjects = await loadPublicObjects();
    updateStore((prev) => ({ ...prev, publicObjects }));
  }, [updateStore]);

  const refreshingRef = useRef<{ accountId: string; done: Promise<void> } | null>(null);

  /** Loads the registry and, for the user's own session, a new grant to keep using it offline. */
  const refreshRegistry = useCallback((): Promise<void> => {
    const session = employeeSession();
    const accountId = session?.getAccount()?.id;
    if (!session || !accountId) return Promise.resolve();
    if (refreshingRef.current?.accountId === accountId) return refreshingRef.current.done;
    const done = exclusively(async () => {
      const [grant, objects, routes, inspections] = await Promise.all([
        session === userSession
          ? session.request<{ server_time: string; expires_at: string }>('/sync/grant', {
              method: 'POST',
            })
          : null,
        loadRegistry(session),
        loadRoutes(session),
        session === userSession ? loadInspections(session) : NO_INSPECTIONS,
      ]);
      if (session.getAccount()?.id !== accountId) return;
      replaceObjects(session, accountId, objects);
      replaceRoutes(session, accountId, () => routes);
      if (!grant) return;
      const now = Date.now();
      // Only the grant's length is taken from the server: this device's clock may differ.
      const leaseExpiresAtMs = now + Date.parse(grant.expires_at) - Date.parse(grant.server_time);
      updateStore((prev) => ({
        ...prev,
        inspections,
        preferences: { ...prev.preferences, leaseExpiresAtMs, lastSyncAtMs: now },
      }));
      setNowMs(now);
    }).finally(() => {
      if (refreshingRef.current?.done === done) refreshingRef.current = null;
    });
    refreshingRef.current = { accountId, done };
    return done;
  }, [exclusively, replaceObjects, replaceRoutes, updateStore]);

  const refreshRoutes = useCallback(
    (): Promise<void> =>
      exclusively(async () => {
        const session = employeeSession();
        const accountId = session?.getAccount()?.id;
        if (!session || !accountId) return;
        const routes = await loadRoutes(session);
        replaceRoutes(session, accountId, () => routes);
      }),
    [exclusively, replaceRoutes]
  );

  /** Sends an inspection or an object's file. Returns why the server refused it, or null. */
  const pushObjectRecord = useCallback(
    async (session: AuthSession, op: SyncOperationEntity): Promise<ApiError | null> => {
      if (op.entityType === 'inspection') {
        const answer = await sendInspection(session, op);
        if (!answer.ok) return answer.error;
        const ownerId = session === userSession ? session.getAccount()?.id : null;
        updateStore((prev) =>
          ownerId && prev.registryOwnerId === ownerId
            ? { ...prev, inspections: [answer.inspection, ...prev.inspections] }
            : prev
        );
        return null;
      }
      const file = storeRef.current.attachments.find((att) => att.id === queuedFileId(op));
      return file && op.objectId ? uploadFile(session, { object_id: op.objectId }, file) : null;
    },
    [updateStore]
  );

  /** Sends this account's queued edits, inspections and files, oldest first, until none is left or the server is unreachable. */
  const pushQueuedEdits = useCallback(
    (): Promise<PushReport> =>
      exclusively(async () => {
        const report: PushReport = { pushed: 0, saved: new Map(), refused: new Map(), error: null };
        const session = employeeSession();
        const owner = session?.getAccount();
        if (!session || !owner) return report;
        const skipped = new Set<string>();
        for (;;) {
          const op = nextQueuedEdit(storeRef.current.syncQueue, owner, skipped);
          if (!op) return report;
          updateStore((prev) => Repository.markEditAttempted(prev, op.operationId));
          try {
            if (op.entityType !== 'infrastructure') {
              const error = await pushObjectRecord(session, op);
              if (error) {
                const text = apiErrorText(storeRef.current.preferences.locale, error);
                updateStore((prev) => Repository.refuseEdit(prev, op, text, null));
                report.refused.set(op.operationId, { error, serverVersion: null });
              } else {
                updateStore((prev) => Repository.discardEdit(prev, op.operationId));
                report.pushed++;
              }
              continue;
            }
            const result = await pushEdit(session, op);
            if (result.ok) {
              updateStore((prev) => Repository.settleEdit(prev, op, result.object));
              mergeObject(session, owner.id, result.object);
              report.saved.set(op.operationId, result.object);
              report.pushed++;
            } else {
              const text = apiErrorText(storeRef.current.preferences.locale, result.error);
              updateStore((prev) => Repository.refuseEdit(prev, op, text, result.serverVersion));
              report.refused.set(op.operationId, result);
            }
          } catch (err) {
            report.error = err;
            // A fault on one edit must not hold back the others.
            if (!(err instanceof ApiError) || err.status !== 500) return report;
            skipped.add(op.operationId);
          }
        }
      }),
    [exclusively, mergeObject, pushObjectRecord, updateStore]
  );

  /** Sends the user's queued reports and their photos, oldest first. */
  const pushQueuedReports = useCallback(
    (): Promise<ReportPushResult> =>
      oneReportRequest(async () => {
        const result: ReportPushResult = {
          sent: new Map(),
          refused: new Map(),
          photosRefused: 0,
          error: null,
        };
        const owner = userSession.getAccount();
        const skipped = new Set<string>();
        while (owner && userSession.getAccount()?.id === owner.id) {
          const op = nextQueuedReport(storeRef.current.syncQueue, owner, skipped);
          if (!op) break;
          try {
            if (op.action === 'upload') {
              const photo = storeRef.current.attachments.find((a) => a.reportId === op.objectId);
              if (!photo || !op.objectId) {
                updateStore((prev) => Repository.discardEdit(prev, op.operationId));
                continue;
              }
              if (await uploadFile(userSession, { report_id: op.objectId }, photo)) result.photosRefused++;
              updateStore((prev) => Repository.removeAttachment(prev, photo.id));
              continue;
            }
            const answer = await sendReport(userSession, op);
            if (answer.ok) {
              updateStore((prev) => Repository.settleReport(prev, op, answer.report));
              result.sent.set(op.operationId, answer.report);
            } else {
              const text = apiErrorText(storeRef.current.preferences.locale, answer.error);
              updateStore((prev) => Repository.refuseEdit(prev, op, text, null));
              result.refused.set(op.operationId, answer.error);
            }
          } catch (err) {
            result.error = err;
            if (!(err instanceof ApiError) || err.status !== 500) break;
            skipped.add(op.operationId);
          }
        }
        return result;
      }),
    [oneReportRequest, updateStore]
  );

  const refreshPersonalData = useCallback(
    (): Promise<void> =>
      oneReportRequest(async () => {
        const ownerId = userSession.getAccount()?.id;
        if (!ownerId) return;
        const [reports, inbox] = await Promise.all([
          loadMyReports(userSession),
          loadNotifications(userSession),
        ]);
        if (userSession.getAccount()?.id !== ownerId) return;
        updateStore((prev) => Repository.replacePersonalData(prev, ownerId, reports, inbox));
        // Those read while the server could not be told.
        const unread = new Set(inbox.filter((n) => n.userId && !n.readAt).map((n) => n.id));
        await Promise.allSettled(
          storeRef.current.inbox
            .filter((n) => n.readAt && unread.has(n.id))
            .map((n) => sendNotificationRead(userSession, n.id))
        );
      }),
    [oneReportRequest, updateStore]
  );

  const refreshManagedReports = useCallback(
    (): Promise<void> =>
      oneReportRequest(async () => {
        const adminId = adminSession.getAccount()?.id;
        if (!adminId) return;
        const reports = await loadManagedReports(adminSession);
        if (adminSession.getAccount()?.id === adminId) setManagedReports(reports);
      }),
    [oneReportRequest]
  );

  const showApiError = useCallback(
    (err: unknown) => {
      // The session has already reported its own end.
      if (err instanceof ApiError && err.status === 401) return;
      setMessage(apiErrorText(store.preferences.locale, err));
    },
    [store.preferences.locale]
  );

  const renewLease = useCallback(async () => {
    if (!isEmployee) return;
    try {
      await refreshRegistry();
      setOfflineMode(false);
      setMessage(L10n.text(store.preferences.locale, 'leaseRenewedMsg'));
    } catch (err) {
      showApiError(err);
    }
  }, [isEmployee, refreshRegistry, setOfflineMode, showApiError, store.preferences.locale]);

  const expireLeaseForTesting = useCallback(() => {
    const now = Date.now();
    updateStore((prev) => ({
      ...prev,
      preferences: { ...prev.preferences, leaseExpiresAtMs: now - 1000 },
    }));
    setNowMs(now);
  }, [updateStore]);

  const completeSignIn = useCallback(async () => {
    try {
      await refreshRegistry();
    } catch (err) {
      showApiError(err);
    }
  }, [refreshRegistry, showApiError]);

  // Load what the server has at start, when the connection returns and when the account changes.
  useEffect(() => {
    // Without a server the last copy stays on the map.
    if (!isEffectiveOffline) refreshPublicObjects().catch(() => undefined);
  }, [isEffectiveOffline, refreshPublicObjects]);

  const registryKey =
    isEmployee && account ? `${account.id}:${account.role}:${account.policyEpoch}` : null;
  useEffect(() => {
    // Failures are shown only for what the user asked for; the offline copy stays in use.
    if (registryKey && !isEffectiveOffline) refreshRegistry().catch(() => undefined);
  }, [registryKey, isEffectiveOffline, refreshRegistry]);

  useEffect(() => {
    if (isEffectiveOffline || (!personalOwnerId && !adminUnlocked)) return;
    const refresh = () => {
      if (document.hidden) return;
      if (personalOwnerId) refreshPersonalData().catch(() => undefined);
      if (adminUnlocked) refreshManagedReports().catch(() => undefined);
      if (isEmployee) refreshRoutes().catch(() => undefined);
    };
    refresh();
    const interval = window.setInterval(refresh, POLL_INTERVAL_MS);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [
    adminUnlocked,
    isEffectiveOffline,
    isEmployee,
    personalOwnerId,
    refreshManagedReports,
    refreshPersonalData,
    refreshRoutes,
  ]);

  const updateProfileName = useCallback(
    async (newName: string) => {
      try {
        await userSession.updateFullName(newName.trim());
        setMessage(L10n.text(store.preferences.locale, 'profileUpdatedMsg'));
      } catch (err) {
        showApiError(err);
      }
    },
    [showApiError, store.preferences.locale]
  );

  const dropLease = useCallback(() => {
    updateStore((prev) => ({
      ...prev,
      preferences: { ...prev.preferences, leaseExpiresAtMs: 0 },
    }));
  }, [updateStore]);

  const logout = useCallback(
    (onDone: () => void) => {
      void userSession.signOut();
      dropLease();
      onDone();
    },
    [dropLease]
  );

  const deleteAccount = useCallback(
    async (onDone: () => void) => {
      const accountId = userSession.getAccount()?.id;
      try {
        await userSession.deleteAccount();
      } catch (err) {
        showApiError(err);
        return;
      }
      updateStore((prev) => {
        const isDropped = (op: SyncOperationEntity) => Boolean(op.ownerId) && op.ownerId === accountId;
        const dropped = prev.syncQueue.filter(isDropped);
        const droppedReports = new Set(dropped.filter(isReportOperation).map((op) => op.objectId));
        const droppedFiles = new Set(dropped.map(queuedFileId));
        return {
          ...prev,
          accounts: prev.accounts.filter((a) => a.id !== accountId),
          syncQueue: prev.syncQueue.filter((op) => !isDropped(op)),
          attachments: prev.attachments.filter(
            (att) =>
              !droppedFiles.has(att.id) && (att.reportId === null || !droppedReports.has(att.reportId))
          ),
          preferences: { ...prev.preferences, leaseExpiresAtMs: 0 },
        };
      });
      onDone();
    },
    [showApiError, updateStore]
  );

  const getDraft = useCallback(
    (draftId: string) => store.drafts[draftId]?.payloadJson ?? null,
    [store.drafts]
  );

  const saveDraft = useCallback(
    (draftId: string, payloadJson: string) => {
      updateStore((prev) => ({
        ...prev,
        drafts: {
          ...prev.drafts,
          [draftId]: { draftId, payloadJson, updatedAtMs: Date.now() },
        },
      }));
    },
    [updateStore]
  );

  const saveInfrastructureObject = useCallback(
    async (params: ObjectEditParams): Promise<SaveObjectResult | null> => {
      const session = employeeSession();
      const owner = session?.getAccount();
      if (!session || !owner) return null;
      const before = storeRef.current;
      const queued = Repository.queueObjectEdit(before, currentObjects(session), params, owner);
      if (!queued) {
        setMessage(L10n.text(before.preferences.locale, 'objectUnavailableMsg'));
        return null;
      }
      // Keep the form open with its data instead of queueing an edit that would vanish on reload.
      if (!updateStore(() => queued.next)) {
        storeRef.current = before;
        setStore(before);
        return null;
      }
      const { operationId, objectId } = queued.operation;
      const localId = objectId ?? '';
      if (isEffectiveOffline) return { status: 'queued', objectId: localId };
      const { saved, refused } = await pushQueuedEdits();
      const object = saved.get(operationId);
      if (object) {
        if (refused.size > 0) {
          // Deferred: it must win over the caller's success message.
          const text = L10n.text(before.preferences.locale, 'editRefusedMsg');
          window.setTimeout(() => setMessage(text));
        }
        return { status: 'saved', objectId: object.id };
      }
      const refusal = refused.get(operationId);
      if (!refusal) return { status: 'queued', objectId: localId };
      setMessage(apiErrorText(before.preferences.locale, refusal.error));
      return {
        status: refusal.serverVersion === null ? 'refused' : 'conflict',
        objectId: localId,
      };
    },
    [currentObjects, isEffectiveOffline, pushQueuedEdits, updateStore]
  );

  /** Review steps change the server's record directly, so unlike edits they are never queued. */
  const runReviewStep = useCallback(
    async (
      objectId: string,
      doneMessageKey: string,
      step: (
        session: AuthSession,
        object: InfrastructureObjectEntity
      ) => Promise<InfrastructureObjectEntity>
    ) => {
      const locale = storeRef.current.preferences.locale;
      const session = employeeSession();
      const ownerId = session?.getAccount()?.id;
      if (!session || !ownerId) return;
      if (isEffectiveOffline) {
        setMessage(L10n.text(locale, 'reviewNeedsNetworkMsg'));
        return;
      }
      try {
        await exclusively(async () => {
          const object = currentObjects(session).find((o) => o.id === objectId);
          if (object) mergeObject(session, ownerId, await step(session, object));
        });
        setMessage(L10n.text(locale, doneMessageKey));
      } catch (err) {
        showApiError(err);
        // Someone else may have moved the object on, or only some of the steps succeeded.
        refreshRegistry().catch(() => undefined);
      }
    },
    [currentObjects, exclusively, isEffectiveOffline, mergeObject, refreshRegistry, showApiError]
  );

  const submitObjectForReview = useCallback(
    (objectId: string) => void runReviewStep(objectId, 'objectSubmittedMsg', submitForReview),
    [runReviewStep]
  );

  const approveObject = useCallback(
    (objectId: string) => void runReviewStep(objectId, 'objectPublishedMsg', approveAndPublish),
    [runReviewStep]
  );

  const returnObject = useCallback(
    (objectId: string, reason: string) =>
      void runReviewStep(objectId, 'objectReturnedMsg', (session, object) =>
        returnForCorrection(session, object, reason)
      ),
    [runReviewStep]
  );

  const addInspection = useCallback(
    async (params: InspectionParams): Promise<boolean> => {
      const inspector = employeeSession()?.getAccount();
      if (!inspector) return false;
      const before = storeRef.current;
      const locale = before.preferences.locale;
      const { next, operation } = Repository.queueInspection(before, params, inspector);
      // Keep the form open with its data instead of queueing an inspection that would vanish on reload.
      if (!updateStore(() => next)) {
        storeRef.current = before;
        setStore(before);
        return false;
      }
      if (!isEffectiveOffline) {
        const refusal = (await pushQueuedEdits()).refused.get(operation.operationId);
        if (refusal) {
          updateStore((prev) => Repository.discardEdit(prev, operation.operationId));
          setMessage(apiErrorText(locale, refusal.error));
          return false;
        }
      }
      const isQueued = storeRef.current.syncQueue.some((op) => op.operationId === operation.operationId);
      setMessage(L10n.text(locale, isQueued ? 'queued_offline' : 'inspectionSavedMsg'));
      return true;
    },
    [isEffectiveOffline, pushQueuedEdits, updateStore]
  );

  const submitReport = useCallback(
    async (params: ReportParams) => {
      const author = userSession.getAccount();
      if (!author) return null;
      const before = storeRef.current;
      const locale = before.preferences.locale;
      const { next, operation } = Repository.queueReport(before, params, author);
      const localId = operation.objectId ?? '';
      // Keep the form open with its data instead of queueing a report that would vanish on reload.
      if (!updateStore(() => next)) {
        storeRef.current = before;
        setStore(before);
        return null;
      }
      if (isEffectiveOffline) return { status: 'queued' as const, reportId: localId };
      const { sent, refused, photosRefused } = await pushQueuedReports();
      const refusal = refused.get(operation.operationId);
      if (refusal) {
        // The form still holds everything, so it is corrected there rather than in the queue.
        updateStore((prev) => Repository.discardEdit(prev, operation.operationId));
        setMessage(apiErrorText(locale, refusal));
        return null;
      }
      const report = sent.get(operation.operationId);
      if (!report) return { status: 'queued' as const, reportId: localId };
      // Deferred: it must win over the caller's success message.
      if (photosRefused > 0) window.setTimeout(() => setMessage(L10n.text(locale, 'photoRefusedMsg')));
      return { status: 'sent' as const, reportId: report.id };
    },
    [isEffectiveOffline, pushQueuedReports, updateStore]
  );

  /** Routes are calculated and decided on the server, so unlike edits these steps are never queued. */
  const runRouteStep = useCallback(
    async (
      doneMessageKey: string,
      step: (session: AuthSession) => Promise<ApprovedRouteEntity>
    ): Promise<boolean> => {
      const locale = storeRef.current.preferences.locale;
      const session = employeeSession();
      const ownerId = session?.getAccount()?.id;
      if (!session || !ownerId) return false;
      if (isEffectiveOffline) {
        setMessage(L10n.text(locale, 'routeNeedsNetworkMsg'));
        return false;
      }
      try {
        await exclusively(async () => {
          const route = await step(session);
          replaceRoutes(session, ownerId, (prev) => [route, ...prev.filter((r) => r.id !== route.id)]);
        });
        setMessage(L10n.text(locale, doneMessageKey));
        return true;
      } catch (err) {
        showApiError(err);
        // Someone else may have decided on it already.
        refreshRoutes().catch(() => undefined);
        return false;
      }
    },
    [exclusively, isEffectiveOffline, refreshRoutes, replaceRoutes, showApiError]
  );

  const requestRoute = useCallback(
    (objectId: string, origin: GeoPoint) =>
      runRouteStep('routeRequestedMsg', (session) => sendRouteRequest(session, objectId, origin)),
    [runRouteStep]
  );

  const approveRoute = useCallback(
    (routeId: string) =>
      void runRouteStep('routeApprovedMsg', (session) => decideRoute(session, routeId, 'approve')),
    [runRouteStep]
  );

  const withdrawRoute = useCallback(
    (routeId: string) =>
      void runRouteStep('routeWithdrawnMsg', (session) => decideRoute(session, routeId, 'withdraw')),
    [runRouteStep]
  );

  const synchronize = useCallback(async () => {
    if (syncing) return;
    const locale = store.preferences.locale;
    if (!isNetworkConnected) {
      setMessage(L10n.text(locale, 'waitingForNetworkHint'));
      return;
    }
    setSyncing(true);
    try {
      const reports = await pushQueuedReports();
      const report = await pushQueuedEdits();
      await Promise.all([refreshRegistry(), refreshPersonalData()]);
      if (reports.error || report.error) throw reports.error ?? report.error;
      if (adminUnlocked) await refreshManagedReports();
      await refreshPublicObjects().catch(() => undefined);
      updateStore((prev) => ({
        ...prev,
        preferences: { ...prev.preferences, offlineMode: false, lastSyncAtMs: Date.now() },
      }));
      const refusedCount = reports.refused.size + report.refused.size;
      const conflictLabel = L10n.pick(locale, 'Konfliktlar', 'Конфликты', 'Conflicts');
      setMessage(
        `${L10n.text(locale, 'sync')}: ${reports.sent.size + report.pushed} · ${conflictLabel}: ${refusedCount}`
      );
    } catch (err) {
      showApiError(err);
    } finally {
      setNowMs(Date.now());
      setSyncing(false);
    }
  }, [
    adminUnlocked,
    isNetworkConnected,
    pushQueuedEdits,
    pushQueuedReports,
    refreshManagedReports,
    refreshPersonalData,
    refreshPublicObjects,
    refreshRegistry,
    showApiError,
    store.preferences.locale,
    syncing,
    updateStore,
  ]);

  const hasPendingWork = store.syncQueue.some(
    (op) =>
      op.status === 'pending' && isOwnOperation(op, isReportOperation(op) ? userAccount : account)
  );
  // Send what is waiting as soon as the device is online, and keep trying while the server is down.
  useEffect(() => {
    if (isEffectiveOffline || !hasPendingWork) return;
    const flush = async () => {
      const reports = await pushQueuedReports();
      const { pushed, refused } = await pushQueuedEdits();
      const locale = storeRef.current.preferences.locale;
      if (refused.size + reports.refused.size > 0) {
        setMessage(L10n.text(locale, 'editRefusedMsg'));
      } else if (reports.photosRefused > 0) {
        setMessage(L10n.text(locale, 'photoRefusedMsg'));
      } else if (reports.sent.size > 0) {
        setMessage(`${reports.sent.size} ${L10n.text(locale, 'autoSyncCompletedMsg')}`);
      } else if (pushed > 0) {
        setMessage(`${L10n.text(locale, 'sync')}: ${pushed}`);
      }
    };
    const timer = window.setTimeout(() => void flush(), 350);
    const interval = window.setInterval(() => void flush(), POLL_INTERVAL_MS);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(interval);
    };
  }, [hasPendingWork, isEffectiveOffline, pushQueuedEdits, pushQueuedReports]);

  const resolveConflictAcceptServer = useCallback(
    (operationId: string) => {
      updateStore((prev) => Repository.discardEdit(prev, operationId));
      setMessage(L10n.text(store.preferences.locale, 'editDiscardedMsg'));
    },
    [store.preferences.locale, updateStore]
  );

  const resolveConflictRetryLocal = useCallback(
    (operationId: string) => {
      const session = employeeSession();
      const objects = session ? currentObjects(session) : NO_OBJECTS;
      updateStore((prev) => Repository.retryEdit(prev, objects, operationId));
      setMessage(L10n.text(store.preferences.locale, 'editRequeuedMsg'));
    },
    [currentObjects, store.preferences.locale, updateStore]
  );

  const markNotificationRead = useCallback(
    (id: string) => {
      const personal = storeRef.current.inbox.some((n) => n.id === id && n.userId);
      updateStore((prev) => Repository.markNotificationRead(prev, id));
      // If this fails, the next refresh sends it again.
      if (personal) sendNotificationRead(userSession, id).catch(() => undefined);
    },
    [updateStore]
  );

  const markAllNotificationsRead = useCallback(() => {
    const unread = storeRef.current.inbox.filter((n) => n.userId && !n.readAt);
    updateStore((prev) => Repository.markAllNotificationsRead(prev, account));
    unread.forEach((n) => sendNotificationRead(userSession, n.id).catch(() => undefined));
  }, [account, updateStore]);

  const notifications = useMemo(() => {
    const local = store.notifications.filter((n) => isNotificationVisibleTo(n, account));
    const inbox = store.personalOwnerId === personalOwnerId ? store.inbox : [];
    return [...inbox, ...local].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }, [store.notifications, store.inbox, store.personalOwnerId, personalOwnerId, account]);

  const syncQueue = useMemo(
    () => store.syncQueue.filter((op) => isOwnOperation(op, account)),
    [store.syncQueue, account]
  );

  const getObjectById = useCallback(
    (id: string) => {
      if (isIncident(id)) return incidents.find((o) => o.id === id) ?? null;
      return findObjectWithQueuedEdits(allObjects, syncQueue, store.syncedIds[id] ?? id);
    },
    [allObjects, incidents, store.syncedIds, syncQueue]
  );

  const startOfflineAreaDownload = useCallback(
    (params: {
      name: string;
      bounds: GeoBounds;
      minZoom: number;
      maxZoom: number;
      onComplete: (area: OfflineAreaRecord) => void;
    }) => {
      setCreatingOfflineArea(true);
      const requiredResources = Math.max(
        1,
        OfflineTileEstimator.estimateTileCount(params.bounds, params.minZoom, params.maxZoom)
      );
      window.setTimeout(() => {
        updateStore((prev) => {
          const newId = prev.nextOfflineAreaId;
          const record: OfflineAreaRecord = {
            id: newId,
            name: params.name,
            bounds: params.bounds,
            minZoom: params.minZoom,
            maxZoom: params.maxZoom,
            completedResources: Math.max(1, Math.floor(requiredResources / 6)),
            requiredResources,
            completedBytes: OfflineTileEstimator.estimateBytes(Math.max(1, Math.floor(requiredResources / 6))),
            isComplete: false,
            isActive: true,
            errorMessage: null,
          };
          return {
            ...prev,
            offlineAreas: [record, ...prev.offlineAreas],
            nextOfflineAreaId: newId + 1,
          };
        });
        setCreatingOfflineArea(false);
      }, 220);
    },
    [updateStore]
  );

  const toggleOfflineAreaPauseResume = useCallback(
    (areaId: number) => {
      updateStore((prev) => ({
        ...prev,
        offlineAreas: prev.offlineAreas.map((a) =>
          a.id === areaId && !a.isComplete ? { ...a, isActive: !a.isActive } : a
        ),
      }));
    },
    [updateStore]
  );

  const deleteOfflineArea = useCallback(
    (areaId: number, onDeleted: () => void) => {
      updateStore((prev) => ({
        ...prev,
        offlineAreas: prev.offlineAreas.filter((a) => a.id !== areaId),
      }));
      onDeleted();
    },
    [updateStore]
  );

  const lockAdminPanel = useCallback(() => {
    void adminSession.signOut();
    setMessage(L10n.text(store.preferences.locale, 'adminClosedMsg'));
  }, [store.preferences.locale]);

  const updateCitizenReportStatus = useCallback(
    async (reportId: string, status: string, resolution: string | null) => {
      const locale = store.preferences.locale;
      try {
        await oneReportRequest(async () => {
          const updated = await updateReport(adminSession, reportId, status, resolution?.trim() || null);
          setManagedReports((prev) => prev.map((r) => (r.id === reportId ? updated : r)));
        });
        setMessage(`${reportNumber(reportId)} · ${L10n.text(locale, status)}`);
      } catch (err) {
        showApiError(err);
      }
    },
    [oneReportRequest, showApiError, store.preferences.locale]
  );

  const value: AppContextValue = {
    state,
    regions: store.regions,
    categories: store.categories,
    allObjects,
    mapMarkers,
    myReports,
    managedReports,
    approvedRoutes,
    registrySession: adminUnlocked ? adminSession : userSession,
    savedInspections,
    queuedFiles: store.attachments,
    syncQueue,
    notifications,
    savedOfflineAreas: store.offlineAreas,
    creatingOfflineArea,
    adminUnlocked,
    clearMessage,
    showMessage,
    setLocale,
    setDarkTheme,
    setOfflineMode,
    renewLease,
    expireLeaseForTesting,
    completeSignIn,
    updateProfileName,
    logout,
    deleteAccount,
    getDraft,
    saveDraft,
    saveInfrastructureObject,
    submitObjectForReview,
    approveObject,
    returnObject,
    addInspection,
    submitReport,
    requestRoute,
    approveRoute,
    withdrawRoute,
    synchronize,
    resolveConflictAcceptServer,
    resolveConflictRetryLocal,
    markNotificationRead,
    markAllNotificationsRead,
    getObjectById,
    startOfflineAreaDownload,
    toggleOfflineAreaPauseResume,
    deleteOfflineArea,
    lockAdminPanel,
    updateCitizenReportStatus,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used within AppProvider');
  return ctx;
}
