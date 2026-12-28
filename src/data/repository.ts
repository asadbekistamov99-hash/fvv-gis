import {
  AppPreferences,
  ApprovedRouteEntity,
  CategoryEntity,
  CitizenReportEntity,
  EmergencySubmissionResult,
  GeoPoint,
  InfrastructureObjectEntity,
  InspectionEntity,
  NotificationEntity,
  ObjectAttachmentEntity,
  RegionEntity,
  SyncOperationEntity,
  UserAccountEntity,
  isLocalIncident,
  isNotificationVisibleTo,
  isOwnOperation,
} from '../types/gis';
import { GeoUtils, representativePoint } from '../core/geoUtils';
import { OfflineAreaRecord } from '../core/offlineMapManager';
import { parsePassport } from '../core/passportFields';
import { ObjectPayload, applyQueuedEdit } from './objectPayload';
import { SeedData } from './seedData';

const STORAGE_KEY = 'fvv_gis_db_v1';

export interface DraftRecord {
  draftId: string;
  payloadJson: string;
  updatedAtMs: number;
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
  attachments: { filename: string; uriString: string }[];
}

export interface StoreSnapshot {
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
  /** Emergency pins, which are not sent to the server yet. */
  incidents: InfrastructureObjectEntity[];
  /** Server ids of objects created here, by the id they had before synchronizing. */
  syncedIds: Record<string, string>;
  inspections: InspectionEntity[];
  reports: CitizenReportEntity[];
  routes: ApprovedRouteEntity[];
  syncQueue: SyncOperationEntity[];
  notifications: NotificationEntity[];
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
    publicObjects: SeedData.createDemoPublicObjects(),
    incidents: [],
    syncedIds: {},
    inspections: [],
    reports: SeedData.createDemoReports(),
    routes: SeedData.createDemoRoutes(),
    syncQueue: [],
    notifications: SeedData.createDemoNotifications(),
    attachments: [],
    drafts: {},
    offlineAreas: [],
    nextOfflineAreaId: 1,
  };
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
    incidents: objects.filter((o) => isLocalIncident(o.id)),
    syncQueue: [
      ...creations.values(),
      ...queue.filter((op) => op.entityType !== 'infrastructure'),
    ],
  };
}

export function loadStore(): StoreSnapshot {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoreSnapshot>;
      if (parsed && Array.isArray(parsed.regions) && parsed.regions.length > 0 && Array.isArray(parsed.infrastructure)) {
        const defaults = createInitialStore();
        return {
          ...defaults,
          ...parsed,
          ...(parsed.publicObjects ? {} : migrateLocalRegistry(parsed)),
          preferences: { ...defaults.preferences, ...(parsed.preferences ?? {}) },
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

/** The oldest edit to send next. Edits of one object go in order, so a skipped one holds the rest back. */
export function nextQueuedEdit(
  queue: SyncOperationEntity[],
  account: UserAccountEntity,
  skippedIds: ReadonlySet<string>
): SyncOperationEntity | null {
  const heldObjects = new Set<string | null>();
  for (const op of [...queue].reverse()) {
    if (op.entityType !== 'infrastructure' || op.status !== 'pending') continue;
    if (!isOwnOperation(op, account)) continue;
    if (!skippedIds.has(op.operationId) && !heldObjects.has(op.objectId)) return op;
    heldObjects.add(op.objectId);
  }
  return null;
}

function serializeEmergencyPayload(
  entity: InfrastructureObjectEntity,
  reportId: string,
  reporterUserId: string | null,
  reporterPhone: string | null
): string {
  const map: Record<string, unknown> = {
    id: entity.id,
    code: entity.code,
    name: entity.name,
    description: entity.description,
    category_id: entity.categoryId,
    region_id: entity.regionId,
    geometry_json: entity.geometryJson,
    operational_status: entity.operationalStatus,
    lifecycle: entity.lifecycle,
    sensitivity: entity.sensitivity,
    passport_json: entity.passportJson,
    accuracy_m: entity.accuracyM,
    report_id: reportId,
  };
  if (reporterUserId) map.reporter_user_id = reporterUserId;
  if (reporterPhone) map.reporter_phone = reporterPhone;
  return JSON.stringify(map);
}

function deserializeEmergencyPayload(
  obj: Record<string, unknown>,
  id: string,
  updatedAtIso: string
): InfrastructureObjectEntity {
  return {
    id,
    code: typeof obj.code === 'string' ? obj.code : 'EMG-QUEUE',
    name: typeof obj.name === 'string' ? obj.name : 'Emergency Incident',
    description: typeof obj.description === 'string' ? obj.description : '',
    categoryId: typeof obj.category_id === 'string' ? obj.category_id : 'other',
    regionId: typeof obj.region_id === 'string' ? obj.region_id : 'UZ-TK',
    districtId: null,
    geometryJson:
      typeof obj.geometry_json === 'string'
        ? obj.geometry_json
        : GeoUtils.encodeGeoJson('Point', [{ lat: 41.2995, lon: 69.2401 }]),
    operationalStatus: typeof obj.operational_status === 'string' ? obj.operational_status : 'faulty',
    lifecycle: 'submitted',
    sensitivity: 'public_projected',
    version: 1,
    passportJson: typeof obj.passport_json === 'string' ? obj.passport_json : '{"schema_version":1}',
    accuracyM: typeof obj.accuracy_m === 'number' ? obj.accuracy_m : null,
    updatedAt: updatedAtIso,
    isSynthetic: true,
  };
}

function replaceQueuedUserId(payloadJson: string, fromId: string, toId: string): string {
  try {
    const payload = JSON.parse(payloadJson) as Record<string, unknown>;
    if (payload.user_id === fromId) payload.user_id = toId;
    if (payload.reporter_user_id === fromId) payload.reporter_user_id = toId;
    return JSON.stringify(payload);
  } catch {
    return payloadJson;
  }
}

export const Repository = {
  /**
   * Records on this device may belong to a local account made before sign-in moved to the server.
   * The verified phone number proves ownership, so they follow the user to the server account.
   */
  adoptLocalRecords(store: StoreSnapshot, account: UserAccountEntity): StoreSnapshot {
    const local = store.accounts.find((a) => a.phone === account.phone);
    if (local?.id === account.id) return store;
    if (!local) return { ...store, accounts: [...store.accounts, account] };
    const adoptId = <T extends string | null>(id: T) => (id === local.id ? account.id : id);
    return {
      ...store,
      accounts: store.accounts.map((a) => (a === local ? account : a)),
      reports: store.reports.map((r) => ({ ...r, userId: adoptId(r.userId) })),
      routes: store.routes.map((r) => ({ ...r, requestedBy: adoptId(r.requestedBy) })),
      notifications: store.notifications.map((n) => ({ ...n, userId: adoptId(n.userId) })),
      syncQueue: store.syncQueue.map((op) => ({
        ...op,
        payloadJson: replaceQueuedUserId(op.payloadJson, local.id, account.id),
      })),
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
    };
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
        syncQueue: [operation, ...store.syncQueue.filter((op) => op !== superseded)],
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
        .map((op) =>
          isObjectEdit(op, localId)
            ? { ...op, action: 'update', objectId: saved.id, expectedVersion: saved.version }
            : op
        ),
      attachments: store.attachments.map((att) =>
        att.objectId === localId ? { ...att, objectId: saved.id } : att
      ),
      inspections: store.inspections.map((ins) =>
        ins.objectId === localId ? { ...ins, objectId: saved.id } : ins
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
      (op) => isObjectEdit(op, operation.objectId ?? '') && op.operationId !== operation.operationId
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

  addInspection(
    store: StoreSnapshot,
    params: {
      objectId: string;
      inspectorName: string;
      condition: string;
      operationalStatus: string;
      notes: string;
      nextInspectionDate: string | null;
    }
  ): StoreSnapshot {
    const nowIso = currentIsoUtc();
    const inspection: InspectionEntity = {
      id: makeUuid(),
      objectId: params.objectId,
      inspectorName: params.inspectorName,
      condition: params.condition,
      operationalStatus: params.operationalStatus,
      notes: params.notes.trim(),
      nextInspectionDate: params.nextInspectionDate?.trim() || null,
      createdAt: nowIso,
    };
    return { ...store, inspections: [inspection, ...store.inspections] };
  },

  submitCitizenReport(
    store: StoreSnapshot,
    params: {
      userId: string;
      category: string;
      description: string;
      regionId: string;
      location: GeoPoint | null;
      contactPhone: string | null;
      attachmentCount: number;
      isOffline: boolean;
    }
  ): { next: StoreSnapshot; report: CitizenReportEntity } {
    const nowIso = currentIsoUtc();
    const report: CitizenReportEntity = {
      id: `rep-${makeUuid().slice(0, 8)}`,
      userId: params.userId,
      category: params.category,
      description: params.description.trim(),
      regionId: params.regionId,
      geometryJson: params.location ? GeoUtils.encodeGeoJson('Point', [params.location]) : null,
      contactPhone: params.contactPhone,
      status: params.isOffline ? 'queued_offline' : 'received',
      resolution: null,
      attachmentCount: params.attachmentCount,
      isSynthetic: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const nextReports = [report, ...store.reports];
    let nextSync = store.syncQueue;
    let notif: NotificationEntity;

    if (params.isOffline) {
      const payload = JSON.stringify({
        report_id: report.id,
        user_id: params.userId,
        category: params.category,
        region_id: params.regionId,
        description: report.description,
      });
      const op: SyncOperationEntity = {
        operationId: makeUuid(),
        entityType: 'citizen_report',
        action: 'create',
        objectId: report.id,
        objectName: `${report.id} · ${params.category}`,
        expectedVersion: null,
        payloadJson: payload,
        status: 'pending',
        createdAt: nowIso,
      };
      nextSync = [op, ...store.syncQueue];
      notif = {
        id: makeUuid(),
        userId: params.userId,
        title: 'Murojaat offline navbatga saqlandi',
        body: `${report.id} qurilmada saqlandi va tarmoq tiklanganda avtomatik yuboriladi.`,
        kind: 'report_queued',
        readAt: null,
        createdAt: nowIso,
      };
    } else {
      notif = {
        id: makeUuid(),
        userId: params.userId,
        title: 'Murojaat qabul qilindi',
        body: `Murojaatingiz ro‘yxatga olindi (${report.id}). Shoshilinch holatda 112 ga qo‘ng‘iroq qiling.`,
        kind: 'report_received',
        readAt: null,
        createdAt: nowIso,
      };
    }

    return {
      next: {
        ...store,
        reports: nextReports,
        syncQueue: nextSync,
        notifications: [notif, ...store.notifications],
      },
      report,
    };
  },

  submitEmergencyIncident(
    store: StoreSnapshot,
    params: {
      pinLocation: GeoPoint;
      pinAccuracyM: number | null;
      currentUserLocation: GeoPoint | null;
      categoryId: string;
      hazardTitle: string;
      notes: string;
      regionId: string;
      reporterUserId: string | null;
      reporterPhone: string | null;
      isOffline: boolean;
    }
  ): { next: StoreSnapshot; result: EmergencySubmissionResult } {
    const nowIso = currentIsoUtc();
    const shortHex = makeUuid().replace(/-/g, '').slice(0, 6).toUpperCase();
    const cleanNotes = params.notes.trim();
    const effectiveDescription =
      cleanNotes.length > 0
        ? cleanNotes
        : `${params.hazardTitle} (${params.pinLocation.lat.toFixed(5)}, ${params.pinLocation.lon.toFixed(5)})`;

    const passportMap: Record<string, unknown> = {
      schema_version: 1,
      report_source: 'emergency_map_pin',
      pin_lat: params.pinLocation.lat,
      pin_lon: params.pinLocation.lon,
    };
    if (params.currentUserLocation) {
      passportMap.reporter_gps_lat = params.currentUserLocation.lat;
      passportMap.reporter_gps_lon = params.currentUserLocation.lon;
    }
    if (cleanNotes.length > 0) {
      passportMap.incident_notes = cleanNotes;
    }

    const entity: InfrastructureObjectEntity = {
      id: `emg-${shortHex}`,
      code: `EMG-${shortHex}`,
      name: params.hazardTitle.trim() || 'Emergency Incident',
      description: effectiveDescription,
      categoryId: params.categoryId,
      regionId: params.regionId,
      districtId: null,
      geometryJson: GeoUtils.encodeGeoJson('Point', [params.pinLocation]),
      operationalStatus: 'faulty',
      lifecycle: 'submitted',
      sensitivity: 'public_projected',
      version: 1,
      passportJson: JSON.stringify(passportMap),
      accuracyM: params.pinAccuracyM,
      updatedAt: nowIso,
      isSynthetic: true,
    };

    const reportId = `rep-emg-${shortHex}`;
    const gpsSuffix = params.currentUserLocation
      ? ` | GPS: ${params.currentUserLocation.lat.toFixed(5)}, ${params.currentUserLocation.lon.toFixed(5)}`
      : '';
    const report: CitizenReportEntity = {
      id: reportId,
      userId: params.reporterUserId ?? 'guest-emergency',
      category: params.categoryId,
      description: `[${entity.code}] ${params.hazardTitle}: ${effectiveDescription}${gpsSuffix}`,
      regionId: params.regionId,
      geometryJson: entity.geometryJson,
      contactPhone: params.reporterPhone,
      status: params.isOffline ? 'queued_offline' : 'received',
      resolution: null,
      attachmentCount: 0,
      isSynthetic: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const nextReports = [report, ...store.reports];

    if (params.isOffline) {
      const queuedPayload = serializeEmergencyPayload(
        entity,
        reportId,
        params.reporterUserId,
        params.reporterPhone
      );
      const op: SyncOperationEntity = {
        operationId: makeUuid(),
        entityType: 'emergency_incident',
        action: 'create',
        objectId: entity.id,
        objectName: `${entity.code} · ${entity.name}`,
        expectedVersion: null,
        payloadJson: queuedPayload,
        status: 'pending',
        createdAt: nowIso,
      };
      const notif: NotificationEntity = {
        id: makeUuid(),
        userId: params.reporterUserId,
        title: `${entity.code} · ${entity.name}`,
        body: `${params.pinLocation.lat.toFixed(4)}, ${params.pinLocation.lon.toFixed(4)} — Offline navbatga saqlandi. Tarmoq tiklanganda markaziy reyestrga avtomatik yuboriladi.`,
        kind: 'emergency_queued',
        readAt: null,
        createdAt: nowIso,
      };
      return {
        next: {
          ...store,
          reports: nextReports,
          syncQueue: [op, ...store.syncQueue],
          notifications: [notif, ...store.notifications],
        },
        result: { code: entity.code, entity: null, queuedOffline: true },
      };
    }

    const notif: NotificationEntity = {
      id: makeUuid(),
      userId: params.reporterUserId,
      title: `${entity.code} · ${params.hazardTitle}`,
      body: `${params.pinLocation.lat.toFixed(4)}, ${params.pinLocation.lon.toFixed(4)} — Markaziy reyestrga yuborildi. Xavf kuchli bo‘lsa 112 ga qo‘ng‘iroq qiling.`,
      kind: 'emergency_incident',
      readAt: null,
      createdAt: nowIso,
    };

    return {
      next: {
        ...store,
        incidents: [entity, ...store.incidents],
        reports: nextReports,
        notifications: [notif, ...store.notifications],
      },
      result: { code: entity.code, entity, queuedOffline: false },
    };
  },

  requestRoute(
    store: StoreSnapshot,
    obj: InfrastructureObjectEntity,
    origin: GeoPoint,
    requestedById: string
  ): { ok: true; next: StoreSnapshot; route: ApprovedRouteEntity } | { ok: false; error: string } {
    if (obj.lifecycle !== 'published') {
      return { ok: false, error: 'Faqat tasdiqlangan operativ obyektga marshrut tuziladi.' };
    }
    const parsed = GeoUtils.parseGeoJson(obj.geometryJson);
    const dest = parsed ? representativePoint(parsed) : { lat: 41.299, lon: 69.240 };
    const mid1: GeoPoint = {
      lat: (origin.lat * 2 + dest.lat) / 3.0,
      lon: (origin.lon * 2 + dest.lon) / 3.0,
    };
    const mid2: GeoPoint = {
      lat: (origin.lat + dest.lat * 2) / 3.0,
      lon: (origin.lon + dest.lon * 2) / 3.0,
    };
    const distance =
      GeoUtils.distanceMeters(origin, mid1) +
      GeoUtils.distanceMeters(mid1, mid2) +
      GeoUtils.distanceMeters(mid2, dest);
    const duration = Math.max(60.0, distance / 11.5);
    const geomJson = GeoUtils.encodeGeoJson('LineString', [origin, mid1, mid2, dest]);
    const stepsJson = JSON.stringify([
      {
        name: 'Boshlang‘ich yo‘nalish',
        distance_m: Math.floor(distance * 0.35),
        duration_s: Math.floor(duration * 0.35),
        maneuver: { type: 'depart', modifier: 'straight', location: [origin.lon, origin.lat] },
      },
      {
        name: 'Markaziy yo‘lak',
        distance_m: Math.floor(distance * 0.4),
        duration_s: Math.floor(duration * 0.4),
        maneuver: { type: 'turn', modifier: 'right', location: [mid1.lon, mid1.lat] },
      },
      {
        name: `${obj.code} manzili`,
        distance_m: Math.floor(distance * 0.25),
        duration_s: Math.floor(duration * 0.25),
        maneuver: { type: 'arrive', modifier: 'straight', location: [dest.lon, dest.lat] },
      },
    ]);

    const route: ApprovedRouteEntity = {
      id: `route-${makeUuid().slice(0, 8)}`,
      destinationObjectId: obj.id,
      destinationName: `${obj.code} · ${obj.name}`,
      requestedBy: requestedById,
      geometryJson: geomJson,
      stepsJson,
      distanceM: distance,
      durationS: duration,
      status: 'pending',
      approvedBy: null,
      expiresAtEpochMs: null,
      sourceDate: '2026-11-01',
      version: 1,
      createdAt: currentIsoUtc(),
    };

    return {
      ok: true,
      next: { ...store, routes: [route, ...store.routes] },
      route,
    };
  },

  approveRoute(store: StoreSnapshot, routeId: string, approverName: string): StoreSnapshot {
    const route = store.routes.find((r) => r.id === routeId);
    if (!route) return store;
    const now = Date.now();
    const updated: ApprovedRouteEntity = {
      ...route,
      status: 'approved',
      approvedBy: approverName,
      expiresAtEpochMs: now + 8 * 3600_000,
      version: route.version + 1,
    };
    const notif: NotificationEntity = {
      id: makeUuid(),
      userId: null,
      title: 'Marshrut tasdiqlandi',
      body: `${route.destinationName} uchun marshrut tasdiqlandi.`,
      kind: 'route_approved',
      readAt: null,
      createdAt: currentIsoUtc(),
    };
    return {
      ...store,
      routes: store.routes.map((r) => (r.id === routeId ? updated : r)),
      notifications: [notif, ...store.notifications],
    };
  },

  withdrawRoute(store: StoreSnapshot, routeId: string): StoreSnapshot {
    return {
      ...store,
      routes: store.routes.map((r) =>
        r.id === routeId
          ? {
              ...r,
              status: 'withdrawn',
              expiresAtEpochMs: Date.now(),
              version: r.version + 1,
            }
          : r
      ),
    };
  },

  /** Settles queued citizen reports and emergency pins, which are still kept on this device only. */
  flushLocalReports(
    store: StoreSnapshot,
    clearOfflineFlag = true
  ): { next: StoreSnapshot; pushedReports: number } {
    const pending = store.syncQueue.filter(
      (op) => op.status === 'pending' && op.entityType !== 'infrastructure'
    );
    let pushedReports = 0;
    const nowIso = currentIsoUtc();

    let incidents = [...store.incidents];
    let reports = [...store.reports];
    let syncQueue = [...store.syncQueue];
    const notifications = [...store.notifications];

    for (const op of pending) {
      let payload: Record<string, unknown> | null = null;
      try {
        payload = JSON.parse(op.payloadJson) as Record<string, unknown>;
      } catch {
        payload = null;
      }

      if (!payload || typeof payload !== 'object') {
        syncQueue = syncQueue.map((item) =>
          item.operationId === op.operationId
            ? { ...item, status: 'conflict', errorMessage: 'Payload formati noto‘g‘ri' }
            : item
        );
        continue;
      }

      if (op.entityType === 'emergency_incident') {
        const entity = deserializeEmergencyPayload(
          payload,
          op.objectId ?? `emg-${makeUuid().slice(0, 6)}`,
          nowIso
        );
        incidents = [entity, ...incidents.filter((o) => o.id !== entity.id)];
        const reportId = typeof payload.report_id === 'string' ? payload.report_id : null;
        if (reportId) {
          reports = reports.map((r) =>
            r.id === reportId ? { ...r, status: 'received', updatedAt: nowIso } : r
          );
        }
        const reporterUserId =
          typeof payload.reporter_user_id === 'string' ? payload.reporter_user_id : null;
        notifications.unshift({
          id: makeUuid(),
          userId: reporterUserId,
          title: `${entity.code} · ${entity.name}`,
          body: 'Offline navbatdan markaziy reyestrga yuborildi.',
          kind: 'emergency_synced',
          readAt: null,
          createdAt: nowIso,
        });
        syncQueue = syncQueue.filter((item) => item.operationId !== op.operationId);
        pushedReports++;
      } else {
        const reportId =
          typeof payload.report_id === 'string' ? payload.report_id : op.objectId;
        if (reportId) {
          reports = reports.map((r) =>
            r.id === reportId ? { ...r, status: 'received', updatedAt: nowIso } : r
          );
        }
        const userId = typeof payload.user_id === 'string' ? payload.user_id : null;
        notifications.unshift({
          id: makeUuid(),
          userId,
          title: `Murojaat yuborildi (${reportId ?? op.objectName})`,
          body: 'Offline navbatdagi murojaat markaziy tizimga muvaffaqiyatli yuklandi.',
          kind: 'report_synced',
          readAt: null,
          createdAt: nowIso,
        });
        syncQueue = syncQueue.filter((item) => item.operationId !== op.operationId);
        pushedReports++;
      }
    }

    const now = Date.now();
    const nextPrefs: AppPreferences = {
      ...store.preferences,
      offlineMode: clearOfflineFlag ? false : store.preferences.offlineMode,
      lastSyncAtMs:
        pushedReports > 0 || clearOfflineFlag ? now : store.preferences.lastSyncAtMs,
    };

    return {
      next: {
        ...store,
        preferences: nextPrefs,
        incidents,
        reports,
        syncQueue,
        notifications,
      },
      pushedReports,
    };
  },

  /** Drops a refused edit, together with the files of an object that was never created. */
  discardEdit(store: StoreSnapshot, operationId: string): StoreSnapshot {
    const discarded = store.syncQueue.find((op) => op.operationId === operationId);
    return {
      ...store,
      syncQueue: store.syncQueue.filter((op) => op !== discarded),
      attachments:
        discarded?.action === 'create'
          ? store.attachments.filter((att) => att.objectId !== discarded.objectId)
          : store.attachments,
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
    return {
      ...store,
      notifications: store.notifications.map((n) =>
        n.id === id ? { ...n, readAt: n.readAt ?? nowIso } : n
      ),
    };
  },

  markAllNotificationsRead(store: StoreSnapshot, account: UserAccountEntity | null): StoreSnapshot {
    const nowIso = currentIsoUtc();
    return {
      ...store,
      notifications: store.notifications.map((n) =>
        n.readAt || !isNotificationVisibleTo(n, account) ? n : { ...n, readAt: nowIso }
      ),
    };
  },

  updateCitizenReportStatus(
    store: StoreSnapshot,
    reportId: string,
    status: string,
    resolution: string | null
  ): StoreSnapshot {
    const nowIso = currentIsoUtc();
    const target = store.reports.find((r) => r.id === reportId);
    if (!target) return store;
    const cleanResolution = resolution?.trim() ? resolution.trim() : target.resolution ?? null;
    const updated: CitizenReportEntity = {
      ...target,
      status,
      resolution: cleanResolution,
      updatedAt: nowIso,
    };
    const notif: NotificationEntity = {
      id: makeUuid(),
      userId: target.userId,
      title: `Murojaat holati: ${status}`,
      body: `${reportId}${cleanResolution ? ` — ${cleanResolution}` : ''}`,
      kind: 'report_status',
      readAt: null,
      createdAt: nowIso,
    };
    return {
      ...store,
      reports: store.reports.map((r) => (r.id === reportId ? updated : r)),
      notifications: [notif, ...store.notifications],
    };
  },
};
