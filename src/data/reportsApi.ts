import { ApiError } from '../core/apiClient';
import { AuthSession } from '../core/authSession';
import {
  CitizenReportEntity,
  NotificationEntity,
  SyncOperationEntity,
} from '../types/gis';
import { isRefusal } from './filesApi';

const PAGE_SIZE = 500;

/** Body of a queued report. The server compares it on a repeat, so it must not change once queued. */
export interface ReportPayload {
  category: string;
  description: string;
  region_id: string;
  geometry: object | null;
  contact_information: string | null;
  /** Reports queued by earlier versions. */
  contact_phone?: string | null;
  reported_at: string;
}

interface ServerReport {
  id: string;
  user_id: string;
  category: string;
  description: string;
  geometry: object | null;
  contact_information: string | null;
  region_id: string | null;
  status: string;
  resolution: string | null;
  is_synthetic: boolean;
  reported_at: string | null;
  created_at: string;
  updated_at: string;
}

interface ServerNotification {
  id: string;
  title: string;
  body: string;
  kind: string;
  target_id: string | null;
  is_public: boolean;
  read_at: string | null;
  created_at: string;
}

export function toReport(row: ServerReport): CitizenReportEntity {
  return {
    id: row.id,
    userId: row.user_id,
    category: row.category,
    description: row.description,
    regionId: row.region_id,
    geometryJson: row.geometry && JSON.stringify(row.geometry),
    contactPhone: row.contact_information,
    status: row.status,
    resolution: row.resolution,
    isSynthetic: row.is_synthetic,
    reportedAt: row.reported_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function loadReports(session: AuthSession, path: string): Promise<CitizenReportEntity[]> {
  const byId = new Map<string, CitizenReportEntity>();
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { items, total } = await session.request<{ items: ServerReport[]; total: number }>(
      `${path}?limit=${PAGE_SIZE}&offset=${offset}`
    );
    items.forEach((item) => byId.set(item.id, toReport(item)));
    if (offset + PAGE_SIZE >= total) return [...byId.values()];
  }
}

export function loadMyReports(session: AuthSession) {
  return loadReports(session, '/reports/my');
}

/** The reports this session may triage; the server applies its regional scope. */
export function loadManagedReports(session: AuthSession) {
  return loadReports(session, '/reports');
}

/** Sends one queued report. Repeating it is safe: the server recognizes the operation id. */
export async function sendReport(
  session: AuthSession,
  op: SyncOperationEntity
): Promise<{ ok: true; report: CitizenReportEntity } | { ok: false; error: ApiError }> {
  try {
    const row = await session.request<ServerReport>('/reports', {
      method: 'POST',
      headers: { 'Idempotency-Key': op.operationId },
      body: {
        ...(JSON.parse(op.payloadJson) as ReportPayload),
        is_synthetic: session.getAccount()?.isSynthetic ?? false,
      },
    });
    return { ok: true, report: toReport(row) };
  } catch (err) {
    if (isRefusal(err)) return { ok: false, error: err };
    throw err;
  }
}

export async function updateReport(
  session: AuthSession,
  reportId: string,
  status: string,
  resolution: string | null
): Promise<CitizenReportEntity> {
  return toReport(
    await session.request<ServerReport>(`/reports/${reportId}`, {
      method: 'PATCH',
      body: { status, resolution },
    })
  );
}

export async function loadNotifications(session: AuthSession): Promise<NotificationEntity[]> {
  const { items } = await session.request<{ items: ServerNotification[] }>('/notifications?limit=100');
  const ownerId = session.getAccount()?.id ?? null;
  return items.map((row) => ({
    id: row.id,
    userId: row.is_public ? null : ownerId,
    title: row.title,
    body: row.body,
    kind: row.kind,
    targetId: row.target_id,
    readAt: row.read_at,
    createdAt: row.created_at,
  }));
}

export async function markNotificationRead(session: AuthSession, id: string): Promise<void> {
  await session.request(`/notifications/${id}/read`, { method: 'POST' });
}
