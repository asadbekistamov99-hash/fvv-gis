import { ApiError } from '../core/apiClient';
import { dataUrlToBlob } from '../core/attachmentFile';
import { AuthSession } from '../core/authSession';
import { ObjectAttachmentEntity } from '../types/gis';

/** Answers about the record itself; anything else can succeed later. */
const REFUSED_STATUSES = new Set([403, 404, 409, 410, 413, 422]);

export function isRefusal(err: unknown): err is ApiError {
  return err instanceof ApiError && REFUSED_STATUSES.has(err.status);
}

/** The record on the server that a file belongs to. */
export type FileOwner = { report_id: string } | { object_id: string };

export interface ServerFile {
  id: string;
  filename: string;
  /** Only a file that the virus scan found 'clean' can be opened. */
  scan_status: string;
}

/**
 * Returns why the server will never take this file, or null once it has it. A repeated upload is not
 * stored twice.
 */
export async function uploadFile(
  session: AuthSession,
  owner: FileOwner,
  file: ObjectAttachmentEntity
): Promise<ApiError | null> {
  const form = new FormData();
  Object.entries(owner).forEach(([key, id]) => form.append(key, id));
  try {
    form.append('file', dataUrlToBlob(file.uriString), file.filename);
  } catch {
    return new ApiError(422, 'UNREADABLE_FILE', file.filename);
  }
  try {
    await session.request('/attachments', { method: 'POST', body: form });
    return null;
  } catch (err) {
    if (isRefusal(err)) return err;
    throw err;
  }
}

export async function loadFiles(session: AuthSession, owner: FileOwner): Promise<ServerFile[]> {
  const path = 'report_id' in owner ? `/reports/${owner.report_id}` : `/infrastructure/${owner.object_id}`;
  return (await session.request<{ items: ServerFile[] }>(`${path}/attachments`)).items;
}

export function downloadFile(session: AuthSession, fileId: string): Promise<Blob> {
  return session.request<Blob>(`/attachments/${fileId}/download`, { asBlob: true });
}
