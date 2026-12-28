import {
  AppPreferences,
  ApprovedRouteEntity,
  CategoryEntity,
  CitizenReportEntity,
  GeoPoint,
  InfrastructureObjectEntity,
  InspectionEntity,
  NotificationEntity,
  ObjectAttachmentEntity,
  RegionEntity,
  SyncOperationEntity,
  UserAccountEntity,
  isNotificationVisibleTo,
  isOwnOperation,
} from '../types/gis';
import { GeoUtils } from '../core/geoUtils';
import { OfflineAreaRecord } from '../core/offlineMapManager';
import { parsePassport } from '../core/passportFields';
import { ObjectPayload, applyQueuedEdit } from './objectPayload';
import { emergencyCategory, isEmergencyReport } from '../core/reports';
import type { InspectionPayload } from './fieldworkApi';
import type { ReportPayload } from './reportsApi';
import { SeedData } from './seedData';

const STORAGE_KEY = 'fvv_gis_db_v1';

export interface DraftRecord {
  draftId: string;
  payloadJson: string;
  updatedAtMs: number;
}

export interface ReportParams {
  category: string;
  description: string;
  regionId: string;
  /** How to reach the author; without it the account's phone or email is sent. */
  contactPhone?: string;
  location: GeoPoint | null;
  photos: { name: string; dataUrl: string }[];
}

export interface InspectionParams {
  objectId: string;
  objectName: string;
  condition: string;
  operationalStatus: string;
  notes: string;
  nextInspectionDate: string | null;
}

export interface ObjectEditParams {
  existingId: string | null;
  /** The version the user saw when they started editing; null for a new object. */
  baseVersion: number | null;
  code: string;
  name: string;
  description: string;
  categoryId: string;
  regionId: string;
  geometryJson: string;
  operationalStatus: string;
  passportJson: string;
  accuracyM: number | null;
  address: string;
  /** Whether citizens may see it; left out to keep it as it is. */
  sensitivity?: string;
  attachments: { filename: string; uriString: string }[];
}

export interface StoreSnapshot {
  /** Absent in snapshots from when inspections, object files and routes lived only in this browser. */
  schemaVersion: number;
  preferences: AppPreferences;
  regions: RegionEntity[];
  categories: CategoryEntity[];
  /** Owners of the records on this device; not a source of roles or permissions. */
  accounts: UserAccountEntity[];
  /** Offline copy of the registry as `registryOwnerId` may see it; removed when they sign out. */
  infrastructure: InfrastructureObjectEntity[];
  registryOwnerId: string | null;
  /** Offline copy of what the server publishes to everyone. */
  publicObjects: InfrastructureObjectEntity[];
  /** Server ids of objects created here, by the id they had before synchronizing. */
  syncedIds: Record<string, string>;
  /** Offline copy, like `infrastructure`, of the latest inspections; unsent ones are in `syncQueue`. */
  inspections: InspectionEntity[];
  /** Offline copy of `personalOwnerId`'s reports on the server; unsent ones are in `syncQueue`. */
  reports: CitizenReportEntity[];
  /** Offline copy of the same account's notifications from the server. */
  inbox: NotificationEntity[];
  personalOwnerId: string | null;
  /** Offline copy, like `infrastructure`, of the routes on the server. */
  routes: ApprovedRouteEntity[];
  syncQueue: SyncOperationEntity[];
  /** Notifications made on this device. */
  notifications: NotificationEntity[];
  /** Files that are still to be uploaded. */
  attachments: ObjectAttachmentEntity[];
  drafts: Record<string, DraftRecord>;
  offlineAreas: OfflineAreaRecord[];
  nextOfflineAreaId: number;
}

export function currentIsoUtc(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function makeUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function createInitialStore(): StoreSnapshot {
  return {
    schemaVersion: 1,
    preferences: {
      locale: 'uz',
      darkTheme: true,
      offlineMode: false,
      leaseExpiresAtMs: 0,
      lastSyncAtMs: 0,
    },
    regions: SeedData.regions,
    categories: SeedData.categories,
    accounts: SeedData.demoAccounts,
    infrastructure: [],
    registryOwnerId: null,
    publicObjects: [],
    syncedIds: {},
    inspections: [],
    reports: [],
    inbox: [],
    personalOwnerId: null,
    routes: [],
    syncQueue: [],
    notifications: [],
    attachments: [],
    drafts: {},
    offlineAreas: [],
    nextOfflineAreaId: 1,
  };
}

function reportOperation(
  payload: ReportPayload,
  ownerId: string | null,
  createdAt: string
): SyncOperationEntity {
  return {
    operationId: makeUuid(),
    entityType: isEmergencyReport(payload) ? 'emergency_incident' : 'citizen_report',
    action: 'create',
    objectId: makeUuid(),
    objectName: payload.description.slice(0, 80),
    expectedVersion: null,
    payloadJson: JSON.stringify(payload),
    status: 'pending',
    ownerId,
    createdAt,
  };
}

function inspectionOperation(
  objectId: string,
  objectName: string,
  payload: InspectionPayload,
  ownerId: string | null,
  createdAt: string
): SyncOperationEntity {
  return {
    operationId: makeUuid(),
    entityType: 'inspection',
    action: 'create',
    objectId,
    objectName,
    expectedVersion: null,
    payloadJson: JSON.stringify(payload),
    status: 'pending',
    ownerId,
    createdAt,
  };
}

function objectFileOperation(
  file: ObjectAttachmentEntity,
  objectId: string,
  ownerId: string | null
): SyncOperationEntity {
  return {
    operationId: makeUuid(),
    entityType: 'object_file',
    action: 'upload',
    objectId,
    objectName: file.filename,
    expectedVersion: null,
    payloadJson: JSON.stringify({ attachment_id: file.id }),
    status: 'pending',
    ownerId,
    createdAt: file.createdAt,
  };
}

/** The entry of `attachments` that an operation uploads. */
export function queuedFileId(op: SyncOperationEntity): string | null {
  if (op.entityType !== 'object_file') return null;
  return (JSON.parse(op.payloadJson) as { attachment_id: string }).attachment_id;
}

/** Passport keys of the old local registry differ from the server's, so they are kept as a note. */
function legacyCreateOperation(id: string, fields: Record<string, unknown>, createdAt: string) {
  const passport = Object.entries(parsePassport(String(fields.passport_json ?? '{}')))
    .filter(([key, value]) => key !== 'schema_version' && value !== null)
    .map(([key, value]) => `${key}: ${String(value)}`);
  const payload: ObjectPayload = {
    code: String(fields.code ?? ''),
    name: String(fields.name ?? ''),
    description: String(fields.description ?? ''),
    category_id: String(fields.category_id ?? 'other'),
    region_id: String(fields.region_id ?? 'UZ-TK'),
    district_id: null,
    geometry: JSON.parse(String(fields.geometry_json)),
    operational_status: String(fields.operational_status ?? 'unknown'),
    passport: passport.length > 0 ? { notes: passport.join('; ') } : {},
    accuracy_m: typeof fields.accuracy_m === 'number' ? fields.accuracy_m : null,
  };
  const operation: SyncOperationEntity = {
    operationId: makeUuid(),
    entityType: 'infrastructure',
    action: 'create',
    objectId: id,
    objectName: `${payload.code} · ${payload.name}`,
    expectedVersion: null,
    payloadJson: JSON.stringify(payload),
    status: 'pending',
    ownerId: null,
    createdAt,
  };
  return operation;
}

/**
 * The registry used to live only in this browser. Objects the user added there become queued
 * creations for the server; the generated demo objects are replaced by the server's own.
 */
export function migrateLocalRegistry(old: Partial<StoreSnapshot>): Partial<StoreSnapshot> {
  const objects = old.infrastructure ?? [];
  const queue = old.syncQueue ?? [];
  const creations = new Map<string, SyncOperationEntity>();
  const add = (id: string, fields: Record<string, unknown>, createdAt: string) => {
    if (!id.startsWith('obj-')) return;
    try {
      creations.set(id, legacyCreateOperation(id, fields, createdAt));
    } catch {
      // Unreadable geometry: there is nothing the server could accept.
    }
  };
  for (const o of objects) {
    const fields = {
      code: o.code,
      name: o.name,
      description: o.description,
      category_id: o.categoryId,
      region_id: o.regionId,
      geometry_json: o.geometryJson,
      operational_status: o.operationalStatus,
      passport_json: o.passportJson,
      accuracy_m: o.accuracyM,
    };
    add(o.id, fields, o.updatedAt);
  }
  // A queued edit is newer than the stored object.
  for (const op of queue) {
    if (op.entityType === 'infrastructure' && op.objectId) {
      add(op.objectId, parsePassport(op.payloadJson), op.createdAt);
    }
  }
  return {
    infrastructure: [],
    syncQueue: [
      ...creations.values(),
      ...queue.filter((op) => op.entityType !== 'infrastructure'),
    ],
  };
}

/**
 * Reports used to stay in this browser even when it said they were sent. Those still open are
 * queued for the server under their author; emergency pins are included, as each has a report.
 */
export function migrateLocalReports(old: StoreSnapshot): Partial<StoreSnapshot> {
  const parseGeometry = (json: string | null) => {
    try {
      return json ? (JSON.parse(json) as object) : null;
    } catch {
      return null;
    }
  };
  const operations = old.reports
    .filter((r) => !r.id.startsWith('rep-demo-') && !['resolved', 'closed'].includes(r.status))
    .map((r): SyncOperationEntity => {
      const isEmergency = r.id.startsWith('rep-emg-');
      const payload: ReportPayload = {
        category: isEmergency ? emergencyCategory(r.category) : r.category,
        description: r.description,
        region_id: r.regionId ?? 'UZ-TK',
        geometry: parseGeometry(r.geometryJson),
        contact_information: r.contactPhone,
        reported_at: r.createdAt,
      };
      return reportOperation(payload, r.userId === 'guest-emergency' ? null : r.userId, r.createdAt);
    });
  return {
    reports: [],
    syncQueue: [...operations, ...old.syncQueue.filter((op) => op.entityType === 'infrastructure')],
    notifications: old.notifications.filter((n) => !/^(report|emergency)_/.test(n.kind)),
  };
}

/**
 * Inspections and object files used to stay in this browser; those of objects that the server has or
 * will get are queued for it. Routes were straight lines drawn here, not real roads, so none is kept.
 */
export function migrateLocalFieldwork(old: StoreSnapshot): Partial<StoreSnapshot> {
  const unborn = new Set(
    old.syncQueue
      .filter((op) => op.entityType === 'infrastructure' && op.action === 'create')
      .map((op) => op.objectId)
  );
  const serverId = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i;
  const targetId = (objectId: string | null): string | null => {
    const id = objectId && (old.syncedIds[objectId] ?? objectId);
    return id && (unborn.has(id) || serverId.test(id)) ? id : null;
  };
  const inspections = (old.inspections as (InspectionEntity & { createdAt: string })[]).flatMap((item) => {
    const objectId = targetId(item.objectId);
    if (!objectId) return [];
    const authors = old.accounts.filter((a) => a.fullName === item.inspectorName);
    const ownerId = authors.length === 1 ? authors[0].id : null;
    const isDate = /^\d{4}-\d{2}-\d{2}$/.test(item.nextInspectionDate ?? '');
    const payload: InspectionPayload = {
      condition: item.condition,
      operational_status: item.operationalStatus,
      // Whoever sends it is recorded as the inspector, so another name must not be lost.
      notes: ownerId ? item.notes : `${item.notes} (${item.inspectorName})`,
      next_inspection_date: isDate ? item.nextInspectionDate : null,
      inspected_at: item.createdAt,
    };
    return [inspectionOperation(objectId, item.notes.slice(0, 80), payload, ownerId, item.createdAt)];
  });
  const files = old.attachments.flatMap((att) => {
    const objectId = targetId(att.objectId);
    return objectId ? [{ ...att, objectId }] : [];
  });
  return {
    inspections: [],
    routes: [],
    syncQueue: [
      ...inspections,
      ...files.map((file) => objectFileOperation(file, file.objectId, null)),
      ...old.syncQueue,
    ],
    attachments: [...files, ...old.attachments.filter((att) => att.reportId !== null)],
    notifications: old.notifications.filter((n) => !n.kind.startsWith('route_')),
  };
}

export function loadStore(): StoreSnapshot {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoreSnapshot>;
      if (parsed && Array.isArray(parsed.regions) && parsed.regions.length > 0 && Array.isArray(parsed.infrastructure)) {
        const defaults = createInitialStore();
        let store: StoreSnapshot = {
          ...defaults,
          ...parsed,
          ...(parsed.publicObjects ? {} : migrateLocalRegistry(parsed)),
          preferences: { ...defaults.preferences, ...(parsed.preferences ?? {}) },
        };
        if (!parsed.inbox) {
          delete (store as { incidents?: unknown }).incidents;
          store = { ...store, ...migrateLocalReports(store) };
        }
        if (!parsed.schemaVersion) store = { ...store, ...migrateLocalFieldwork(store) };
        return {
          ...store,
          // Older versions showed invented samples until the server had answered.
          publicObjects: store.publicObjects.filter((o) => !o.id.startsWith('demo-obj-')),
          notifications: store.notifications.filter((n) => n.id !== 'notif-demo-1'),
          // Their map areas stored nothing but a name.
          offlineAreas: store.offlineAreas.filter((a) => a.isStored),
        };
      }
    }
  } catch {
    // fall through to seed store
  }
  const initial = createInitialStore();
  saveStore(initial);
  return initial;
}

/** Returns false when the browser refused the write (usually the storage quota). */
export function saveStore(snapshot: StoreSnapshot): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
    return true;
  } catch {
    return false;
  }
}

export function isObjectEdit(op: SyncOperationEntity, objectId: string): boolean {
  return op.entityType === 'infrastructure' && op.objectId === objectId;
}

/** The registry object as its editor last saved it, including edits the server has not accepted yet. */
export function findObjectWithQueuedEdits(
  objects: InfrastructureObjectEntity[],
  queue: SyncOperationEntity[],
  objectId: string
): InfrastructureObjectEntity | null {
  const stored = objects.find((o) => o.id === objectId) ?? null;
  // After a refused update the server's copy is shown; a refused new object exists only in the queue.
  const op = queue.find(
    (item) => isObjectEdit(item, objectId) && (item.status === 'pending' || !stored)
  );
  return op ? applyQueuedEdit(stored, op) : stored;
}

/**
 * The oldest registry edit, inspection or object file to send next. Edits of one object go in order,
 * so a skipped one holds the rest back; its other records wait until the server has the object.
 */
export function nextQueuedEdit(
  queue: SyncOperationEntity[],
  account: UserAccountEntity,
  skippedIds: ReadonlySet<string>
): SyncOperationEntity | null {
  const heldObjects = new Set<string | null>();
  const unborn = new Set(
    queue
      .filter((op) => op.entityType === 'infrastructure' && op.action === 'create')
      .map((op) => op.objectId)
  );
  for (const op of [...queue].reverse()) {
    if (isReportOperation(op) || op.status !== 'pending' || !isOwnOperation(op, account)) continue;
    const isEdit = op.entityType === 'infrastructure';
    const isHeld = (isEdit ? heldObjects : unborn).has(op.objectId);
    if (!skippedIds.has(op.operationId) && !isHeld) return op;
    if (isEdit) heldObjects.add(op.objectId);
  }
  return null;
}

export function isReportOperation(op: SyncOperationEntity): boolean {
  return op.entityType === 'citizen_report' || op.entityType === 'emergency_incident';
}

/** The oldest report, or remaining photos of a sent one, to send next. */
export function nextQueuedReport(
  queue: SyncOperationEntity[],
  account: UserAccountEntity,
  skippedIds: ReadonlySet<string>
): SyncOperationEntity | null {
  return (
    [...queue].reverse().find(
      (op) =>
        isReportOperation(op) &&
        op.status === 'pending' &&
        isOwnOperation(op, account) &&
        !skippedIds.has(op.operationId)
    ) ?? null
  );
}

/** Inspections the server does not have yet. */
export function queuedInspections(
  queue: SyncOperationEntity[],
  objectId: string,
  account: UserAccountEntity
): InspectionEntity[] {
  return queue
    .filter(
      (op) => op.entityType === 'inspection' && op.objectId === objectId && isOwnOperation(op, account)
    )
    .map((op) => {
      const payload = JSON.parse(op.payloadJson) as InspectionPayload;
      return {
        id: op.operationId,
        objectId,
        inspectorName: account.fullName,
        condition: payload.condition,
        operationalStatus: payload.operational_status,
        notes: payload.notes,
        nextInspectionDate: payload.next_inspection_date,
        inspectedAt: payload.inspected_at,
        syncStatus: op.status === 'conflict' ? 'conflict' : 'queued_offline',
      };
    });
}

/** Reports the server does not have yet, as their author sees them in the list. */
export function queuedReports(
  queue: SyncOperationEntity[],
  account: UserAccountEntity
): CitizenReportEntity[] {
  return queue
    .filter((op) => isReportOperation(op) && op.action === 'create' && isOwnOperation(op, account))
    .map((op) => {
      const payload = JSON.parse(op.payloadJson) as ReportPayload;
      return {
        id: op.objectId ?? op.operationId,
        userId: account.id,
        category: payload.category,
        description: payload.description,
        regionId: payload.region_id,
        geometryJson: payload.geometry && JSON.stringify(payload.geometry),
        contactPhone: payload.contact_information ?? payload.contact_phone ?? null,
        status: op.status === 'conflict' ? 'conflict' : 'queued_offline',
        resolution: null,
        isSynthetic: account.isSynthetic,
        reportedAt: payload.reported_at,
        createdAt: op.createdAt,
        updatedAt: op.createdAt,
      };
    });
}

export const Repository = {
  /**
   * Records on this device may belong to a local account made before sign-in moved to the server.
   * They follow the test accounts and the employees whose login is still their verified phone number.
   */
  adoptLocalRecords(store: StoreSnapshot, account: UserAccountEntity): StoreSnapshot {
    const testId = SeedData.demoAccounts.find((a) => a.login === account.login)?.id;
    const local = store.accounts.find(
      (a) => a.id === account.id || a.id === testId || (a.phone !== null && a.phone === account.login)
    );
    if (local?.id === account.id) return store;
    if (!local) return { ...store, accounts: [...store.accounts, account] };
    const adoptId = <T extends string | null>(id: T) => (id === local.id ? account.id : id);
    return {
      ...store,
      accounts: store.accounts.map((a) => (a === local ? account : a)),
      notifications: store.notifications.map((n) => ({ ...n, userId: adoptId(n.userId) })),
      syncQueue: store.syncQueue.map((op) => ({ ...op, ownerId: adoptId(op.ownerId ?? null) })),
    };
  },

  /**
   * Queues an edit of a registry object. Every edit goes through the queue, online or not, so that
   * a lost answer can be repeated under the same operation id instead of creating a duplicate.
   * Returns null when the object being edited is no longer available.
   */
  queueObjectEdit(
    store: StoreSnapshot,
    objects: InfrastructureObjectEntity[],
    params: ObjectEditParams,
    account: UserAccountEntity
  ): { next: StoreSnapshot; operation: SyncOperationEntity } | null {
    const nowIso = currentIsoUtc();
    const existingId = params.existingId && (store.syncedIds[params.existingId] ?? params.existingId);
    const objectId = existingId ?? makeUuid();
    const existing = objects.find((o) => o.id === objectId) ?? null;
    const queued = store.syncQueue.filter(
      (op) => isObjectEdit(op, objectId) && isOwnOperation(op, account)
    );
    if (existingId && !existing && queued.length === 0) return null;
    // This save already contains an earlier queued edit, so it replaces it, unless the server may
    // have applied that one already: then this edit follows it.
    const superseded = queued.find((op) => !op.attempted);
    const isUpdate = existing !== null || queued.some((op) => op.attempted);
    const payload: ObjectPayload = {
      code: params.code.trim(),
      name: params.name.trim(),
      description: params.description.trim(),
      category_id: params.categoryId,
      region_id: params.regionId,
      district_id: existing?.regionId === params.regionId ? existing.districtId : null,
      geometry: JSON.parse(params.geometryJson),
      operational_status: params.operationalStatus,
      passport: JSON.parse(params.passportJson) as Record<string, unknown>,
      accuracy_m: params.accuracyM,
      address: params.address.trim() || null,
    };
    if (params.sensitivity && params.sensitivity !== (existing?.sensitivity ?? 'internal')) {
      payload.sensitivity = params.sensitivity;
    }
    const operation: SyncOperationEntity = {
      operationId: makeUuid(),
      entityType: 'infrastructure',
      action: isUpdate ? 'update' : 'create',
      objectId,
      objectName: `${payload.code} · ${payload.name}`,
      expectedVersion:
        superseded?.status === 'pending'
          ? superseded.expectedVersion
          : params.baseVersion ?? existing?.version ?? null,
      payloadJson: JSON.stringify(payload),
      status: 'pending',
      ownerId: account.id,
      createdAt: nowIso,
    };
    const attachments: ObjectAttachmentEntity[] = params.attachments.map((att) => ({
      id: makeUuid(),
      objectId,
      reportId: null,
      filename: att.filename,
      mimeType: att.filename.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg',
      uriString: att.uriString,
      scanStatus: 'quarantined_local',
      createdAt: nowIso,
    }));
    const drafts = { ...store.drafts };
    delete drafts[params.existingId ?? 'new-object'];
    return {
      next: {
        ...store,
        syncQueue: [
          ...attachments.map((file) => objectFileOperation(file, objectId, account.id)),
          operation,
          ...store.syncQueue.filter((op) => op !== superseded),
        ],
        attachments: [...attachments, ...store.attachments],
        drafts,
      },
      operation,
    };
  },

  markEditAttempted(store: StoreSnapshot, operationId: string): StoreSnapshot {
    return {
      ...store,
      syncQueue: store.syncQueue.map((op) =>
        op.operationId === operationId ? { ...op, attempted: true } : op
      ),
    };
  },

  /** The server accepted an edit: later edits and local records follow the object it returned. */
  settleEdit(
    store: StoreSnapshot,
    operation: SyncOperationEntity,
    saved: InfrastructureObjectEntity
  ): StoreSnapshot {
    const localId = operation.objectId ?? saved.id;
    return {
      ...store,
      syncQueue: store.syncQueue
        .filter((op) => op.operationId !== operation.operationId)
        .map((op) => {
          if (isObjectEdit(op, localId)) {
            return { ...op, action: 'update', objectId: saved.id, expectedVersion: saved.version };
          }
          return op.objectId === localId ? { ...op, objectId: saved.id } : op;
        }),
      attachments: store.attachments.map((att) =>
        att.objectId === localId ? { ...att, objectId: saved.id } : att
      ),
      syncedIds:
        localId === saved.id ? store.syncedIds : { ...store.syncedIds, [localId]: saved.id },
    };
  },

  /** The server refused an edit: it stays in the queue for its author to retry, correct or discard. */
  refuseEdit(
    store: StoreSnapshot,
    operation: SyncOperationEntity,
    errorMessage: string,
    serverVersion: number | null
  ): StoreSnapshot {
    const newer = store.syncQueue.filter(
      (op) =>
        operation.entityType === 'infrastructure' &&
        isObjectEdit(op, operation.objectId ?? '') &&
        op.operationId !== operation.operationId
    );
    if (operation.action === 'create' && newer.length > 0) {
      // A later save holds the complete object, so it takes over as the creation.
      return {
        ...store,
        syncQueue: store.syncQueue
          .filter((op) => op.operationId !== operation.operationId)
          .map((op) => (newer.includes(op) ? { ...op, action: 'create' } : op)),
      };
    }
    return {
      ...store,
      syncQueue: store.syncQueue.map((op) =>
        op.operationId === operation.operationId
          ? { ...op, status: 'conflict', attempted: false, errorMessage, serverVersion }
          : op
      ),
    };
  },

  /** Queues an inspection. The server records it under the account that sends it. */
  queueInspection(
    store: StoreSnapshot,
    params: InspectionParams,
    account: UserAccountEntity
  ): { next: StoreSnapshot; operation: SyncOperationEntity } {
    const nowIso = currentIsoUtc();
    const operation = inspectionOperation(
      params.objectId,
      params.objectName,
      {
        condition: params.condition,
        operational_status: params.operationalStatus,
        notes: params.notes.trim(),
        next_inspection_date: params.nextInspectionDate,
        inspected_at: nowIso,
      },
      account.id,
      nowIso
    );
    return { next: { ...store, syncQueue: [operation, ...store.syncQueue] }, operation };
  },

  /**
   * Queues a report. Like registry edits, reports always go through the queue, so one whose answer
   * was lost is repeated under the same operation id instead of being registered twice.
   */
  queueReport(
    store: StoreSnapshot,
    params: ReportParams,
    account: UserAccountEntity
  ): { next: StoreSnapshot; operation: SyncOperationEntity } {
    const nowIso = currentIsoUtc();
    const operation = reportOperation(
      {
        category: params.category,
        description: params.description.trim(),
        region_id: params.regionId,
        geometry: params.location
          ? (JSON.parse(GeoUtils.encodeGeoJson('Point', [params.location])) as object)
          : null,
        contact_information: params.contactPhone || account.phone || account.email,
        reported_at: nowIso,
      },
      account.id,
      nowIso
    );
    const photos: ObjectAttachmentEntity[] = params.photos.map((photo) => ({
      id: makeUuid(),
      objectId: null,
      reportId: operation.objectId,
      filename: photo.name,
      mimeType: photo.dataUrl.slice('data:'.length).split(';')[0],
      uriString: photo.dataUrl,
      scanStatus: 'quarantined_local',
      createdAt: nowIso,
    }));
    return {
      next: {
        ...store,
        syncQueue: [operation, ...store.syncQueue],
        attachments: [...photos, ...store.attachments],
      },
      operation,
    };
  },

  /** The server registered a report: what is left of its operation is uploading the photos. */
  settleReport(
    store: StoreSnapshot,
    operation: SyncOperationEntity,
    report: CitizenReportEntity
  ): StoreSnapshot {
    const hasPhotos = store.attachments.some((att) => att.reportId === operation.objectId);
    return {
      ...store,
      syncQueue: store.syncQueue.flatMap((op) => {
        if (op.operationId !== operation.operationId) return [op];
        return hasPhotos ? [{ ...op, action: 'upload', objectId: report.id }] : [];
      }),
      attachments: store.attachments.map((att) =>
        att.reportId !== null && att.reportId === operation.objectId
          ? { ...att, reportId: report.id }
          : att
      ),
      // The author may have signed out while the report was being sent.
      reports:
        store.personalOwnerId === report.userId
          ? [report, ...store.reports.filter((r) => r.id !== report.id)]
          : store.reports,
    };
  },

  removeAttachment(store: StoreSnapshot, attachmentId: string): StoreSnapshot {
    return { ...store, attachments: store.attachments.filter((att) => att.id !== attachmentId) };
  },

  /** Replaces the offline copy, keeping what was read here before the server heard of it. */
  replacePersonalData(
    store: StoreSnapshot,
    ownerId: string,
    reports: CitizenReportEntity[],
    inbox: NotificationEntity[]
  ): StoreSnapshot {
    const readHere = new Map(
      store.personalOwnerId === ownerId ? store.inbox.map((n) => [n.id, n.readAt]) : []
    );
    return {
      ...store,
      personalOwnerId: ownerId,
      reports,
      inbox: inbox.map((n) => ({ ...n, readAt: n.readAt ?? readHere.get(n.id) ?? null })),
    };
  },

  /**
   * Drops an operation together with its file or, when it would have created a record, with
   * everything queued for that record.
   */
  discardEdit(store: StoreSnapshot, operationId: string): StoreSnapshot {
    const discarded = store.syncQueue.find((op) => op.operationId === operationId);
    if (!discarded) return store;
    if (discarded.entityType === 'inspection' || discarded.entityType === 'object_file') {
      const fileId = queuedFileId(discarded);
      return {
        ...store,
        syncQueue: store.syncQueue.filter((op) => op !== discarded),
        attachments: store.attachments.filter((att) => att.id !== fileId),
      };
    }
    const isUnborn = discarded.action === 'create';
    return {
      ...store,
      syncQueue: store.syncQueue.filter(
        (op) => op !== discarded && !(isUnborn && op.objectId === discarded.objectId)
      ),
      attachments: store.attachments.filter(
        (att) => !isUnborn || (att.objectId ?? att.reportId) !== discarded.objectId
      ),
    };
  },

  /** Queues a refused edit again, now meant to replace the version that is on the server. */
  retryEdit(
    store: StoreSnapshot,
    objects: InfrastructureObjectEntity[],
    operationId: string
  ): StoreSnapshot {
    return {
      ...store,
      syncQueue: store.syncQueue.map((op) => {
        if (op.operationId !== operationId) return op;
        const known = objects.find((o) => o.id === op.objectId)?.version ?? op.expectedVersion;
        return {
          ...op,
          operationId: makeUuid(),
          expectedVersion: op.action === 'create' ? null : Math.max(op.serverVersion ?? 0, known ?? 0) || null,
          status: 'pending',
          errorMessage: null,
          serverVersion: null,
        };
      }),
    };
  },

  markNotificationRead(store: StoreSnapshot, id: string): StoreSnapshot {
    const nowIso = currentIsoUtc();
    const mark = (n: NotificationEntity) =>
      n.id === id ? { ...n, readAt: n.readAt ?? nowIso } : n;
    return { ...store, notifications: store.notifications.map(mark), inbox: store.inbox.map(mark) };
  },

  markAllNotificationsRead(store: StoreSnapshot, account: UserAccountEntity | null): StoreSnapshot {
    const nowIso = currentIsoUtc();
    return {
      ...store,
      notifications: store.notifications.map((n) =>
        n.readAt || !isNotificationVisibleTo(n, account) ? n : { ...n, readAt: nowIso }
      ),
      inbox: store.inbox.map((n) => ({ ...n, readAt: n.readAt ?? nowIso })),
    };
  },
};
