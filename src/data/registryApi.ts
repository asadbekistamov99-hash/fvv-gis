import { ApiError, callApi, toApiError } from '../core/apiClient';
import { AuthSession } from '../core/authSession';
import { InfrastructureObjectEntity, SyncOperationEntity } from '../types/gis';
import { PublicFeature, ServerObject, toObject, toPublicObject } from './objectPayload';

const PAGE_SIZE = 500;
const PUBLIC_PAGE_SIZE = 5000;

/** Everything the session may see, with the server applying its scope and draft visibility. */
export async function loadRegistry(session: AuthSession): Promise<InfrastructureObjectEntity[]> {
  const byId = new Map<string, InfrastructureObjectEntity>();
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { items, total } = await session.request<{ items: ServerObject[]; total: number }>(
      `/infrastructure?limit=${PAGE_SIZE}&offset=${offset}`
    );
    items.forEach((item) => byId.set(item.id, toObject(item)));
    if (offset + PAGE_SIZE >= total) return [...byId.values()];
  }
}

export async function loadPublicObjects(): Promise<InfrastructureObjectEntity[]> {
  const objects: InfrastructureObjectEntity[] = [];
  for (let offset = 0; ; offset += PUBLIC_PAGE_SIZE) {
    const { features, total } = await callApi<{ features: PublicFeature[]; total: number }>(
      `/public/gis/objects?limit=${PUBLIC_PAGE_SIZE}&offset=${offset}`
    );
    objects.push(...features.map(toPublicObject));
    if (offset + PUBLIC_PAGE_SIZE >= total) return objects;
  }
}

export type PushResult =
  | { ok: true; object: InfrastructureObjectEntity }
  /** The server refused this edit; `serverVersion` is set when someone else changed the object. */
  | { ok: false; error: ApiError; serverVersion: number | null };

interface BatchResponse {
  results: (
    | { status: 'success'; data: ServerObject }
    | { status: 'conflict' | 'rejected'; error: { status_code: number; detail: unknown } }
  )[];
}

/** Sends one queued edit. Repeating it is safe: the server recognizes the operation id. */
export async function pushEdit(session: AuthSession, op: SyncOperationEntity): Promise<PushResult> {
  const isCreate = op.action === 'create';
  const send = () => {
    const account = session.getAccount();
    return session.request<BatchResponse>('/sync/batch', {
      method: 'POST',
      body: {
        policy_epoch: account?.policyEpoch ?? 0,
        device_id: 'web',
        operations: [
          {
            operation_id: op.operationId,
            action: op.action,
            object_id: isCreate ? null : op.objectId,
            expected_version: isCreate ? null : op.expectedVersion,
            data: {
              ...(JSON.parse(op.payloadJson) as object),
              ...(isCreate && { is_synthetic: account?.isSynthetic ?? false }),
            },
          },
        ],
      },
    });
  };
  let response: BatchResponse;
  try {
    response = await send();
  } catch (err) {
    if (!(err instanceof ApiError)) throw err;
    if (err.status === 422) return { ok: false, error: err, serverVersion: null };
    if (err.code !== 'POLICY_CHANGED') throw err;
    await session.refresh();
    response = await send();
  }
  const result = response.results[0];
  if (result.status === 'success') return { ok: true, object: toObject(result.data) };
  const { status_code, detail } = result.error;
  const current = (detail as { current?: { version?: number } } | null)?.current;
  return {
    ok: false,
    error: toApiError(status_code, { detail }),
    serverVersion: current?.version ?? null,
  };
}

async function transition(
  session: AuthSession,
  path: string,
  object: InfrastructureObjectEntity,
  reason?: string
): Promise<InfrastructureObjectEntity> {
  return toObject(
    await session.request<ServerObject>(path, {
      method: 'POST',
      body: { expected_version: object.version, ...(reason && { reason }) },
    })
  );
}

export function submitForReview(session: AuthSession, object: InfrastructureObjectEntity) {
  return transition(session, `/infrastructure/${object.id}/submit`, object);
}

export function returnForCorrection(
  session: AuthSession,
  object: InfrastructureObjectEntity,
  reason: string
) {
  return transition(session, `/approvals/${object.id}/requires-correction`, object, reason);
}

/** Walks the remaining review steps; the server records and authorizes each of them. */
export async function approveAndPublish(session: AuthSession, object: InfrastructureObjectEntity) {
  let current = object;
  if (current.lifecycle === 'submitted') {
    current = await transition(session, `/infrastructure/${object.id}/review`, current);
  }
  if (current.lifecycle === 'under_review') {
    current = await transition(session, `/approvals/${object.id}/approve`, current);
  }
  return transition(session, `/infrastructure/${object.id}/publish`, current);
}

/** The citizens' map gets a copy without the code, passport or author. */
export async function publishOnPublicMap(session: AuthSession, object: InfrastructureObjectEntity) {
  await session.request(`/infrastructure/${object.id}/publish-public`, { method: 'POST' });
  return object;
}

/** Takes the object out of the registry and off the citizens' map; its history stays on the server. */
export async function archive(session: AuthSession, object: InfrastructureObjectEntity) {
  return toObject(
    await session.request<ServerObject>(`/infrastructure/${object.id}`, {
      method: 'DELETE',
      body: { expected_version: object.version },
    })
  );
}
