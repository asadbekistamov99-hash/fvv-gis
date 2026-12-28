import { ApiError } from '../core/apiClient';
import { AuthSession } from '../core/authSession';
import { GeoUtils } from '../core/geoUtils';
import {
  ApprovedRouteEntity,
  GeoPoint,
  InspectionEntity,
  SyncOperationEntity,
} from '../types/gis';
import { isRefusal } from './filesApi';

/** Body of a queued inspection. The server compares it on a repeat, so it must not change once queued. */
export interface InspectionPayload {
  condition: string;
  operational_status: string;
  notes: string;
  next_inspection_date: string | null;
  inspected_at: string;
}

interface ServerInspection extends InspectionPayload {
  id: string;
  object_id: string;
  inspector_name: string;
}

interface ServerRoute {
  id: string;
  destination_object_id: string;
  destination_name: string;
  requested_by: string;
  requested_by_name: string;
  geometry: object;
  steps: object[];
  distance_m: number;
  duration_s: number;
  status: string;
  approved_by_name: string | null;
  expires_at: string | null;
  source_date: string;
  created_at: string;
}

function toInspection(row: ServerInspection): InspectionEntity {
  return {
    id: row.id,
    objectId: row.object_id,
    inspectorName: row.inspector_name,
    condition: row.condition,
    operationalStatus: row.operational_status,
    notes: row.notes ?? '',
    nextInspectionDate: row.next_inspection_date,
    inspectedAt: row.inspected_at,
    syncStatus: null,
  };
}

function toRoute(row: ServerRoute): ApprovedRouteEntity {
  return {
    id: row.id,
    destinationObjectId: row.destination_object_id,
    destinationName: row.destination_name,
    requestedBy: row.requested_by,
    requestedByName: row.requested_by_name,
    geometryJson: JSON.stringify(row.geometry),
    stepsJson: JSON.stringify(row.steps),
    distanceM: row.distance_m,
    durationS: row.duration_s,
    status: row.status,
    approvedBy: row.approved_by_name,
    expiresAtEpochMs: row.expires_at ? Date.parse(row.expires_at) : null,
    sourceDate: row.source_date,
    createdAt: row.created_at,
  };
}

/** All inspections of one object or, without an id, the latest of every object in reach. */
export async function loadInspections(
  session: AuthSession,
  objectId?: string
): Promise<InspectionEntity[]> {
  const path = objectId ? `/infrastructure/${objectId}/inspections` : '/inspections';
  return (await session.request<{ items: ServerInspection[] }>(path)).items.map(toInspection);
}

/** Sends one queued inspection. Repeating it is safe: the server recognizes the operation id. */
export async function sendInspection(
  session: AuthSession,
  op: SyncOperationEntity
): Promise<{ ok: true; inspection: InspectionEntity } | { ok: false; error: ApiError }> {
  try {
    const row = await session.request<ServerInspection>('/inspections', {
      method: 'POST',
      headers: { 'Idempotency-Key': op.operationId },
      body: { ...(JSON.parse(op.payloadJson) as InspectionPayload), object_id: op.objectId },
    });
    return { ok: true, inspection: toInspection(row) };
  } catch (err) {
    if (isRefusal(err)) return { ok: false, error: err };
    throw err;
  }
}

/** The user's own route requests and those they may decide on. */
export async function loadRoutes(session: AuthSession): Promise<ApprovedRouteEntity[]> {
  return (await session.request<{ items: ServerRoute[] }>('/routes')).items.map(toRoute);
}

export async function requestRoute(
  session: AuthSession,
  objectId: string,
  origin: GeoPoint
): Promise<ApprovedRouteEntity> {
  return toRoute(
    await session.request<ServerRoute>('/routes', {
      method: 'POST',
      body: {
        destination_object_id: objectId,
        origin: JSON.parse(GeoUtils.encodeGeoJson('Point', [origin])) as object,
      },
    })
  );
}

export async function decideRoute(
  session: AuthSession,
  routeId: string,
  decision: 'approve' | 'withdraw'
): Promise<ApprovedRouteEntity> {
  return toRoute(await session.request<ServerRoute>(`/routes/${routeId}/${decision}`, { method: 'POST' }));
}
