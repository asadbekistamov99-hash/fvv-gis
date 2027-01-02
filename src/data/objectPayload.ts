import { InfrastructureObjectEntity, SyncOperationEntity } from '../types/gis';

/** Object fields as the server API names them; what an edit sends and what the queue stores. */
export interface ObjectPayload {
  code: string;
  name: string;
  description: string;
  category_id: string;
  region_id: string;
  district_id: string | null;
  geometry: unknown;
  operational_status: string;
  passport: Record<string, unknown>;
  accuracy_m: number | null;
  address?: string | null;
  /** Sent only when it changes: the server refuses to change it after publication. */
  sensitivity?: string;
}

export interface ServerObject extends Omit<ObjectPayload, 'description'> {
  id: string;
  description: string | null;
  lifecycle: string;
  sensitivity: string;
  version: number;
  updated_at: string;
  is_synthetic: boolean;
}

export interface PublicFeature {
  id: string;
  geometry: unknown;
  properties: {
    code?: string;
    name: string;
    description?: string | null;
    category_id: string;
    region_id: string;
    district_id: string | null;
    operational_status: string;
    accuracy_m?: number | null;
    address?: string | null;
    passport?: Record<string, unknown> | null;
    updated_at: string;
    is_synthetic: boolean;
  };
}

function toIsoSeconds(value: string): string {
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? value : new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function editableFields(data: Omit<ObjectPayload, 'description'> & { description: string | null }) {
  return {
    code: data.code,
    name: data.name,
    description: data.description ?? '',
    categoryId: data.category_id,
    regionId: data.region_id,
    districtId: data.district_id ?? null,
    geometryJson: JSON.stringify(data.geometry),
    operationalStatus: data.operational_status,
    passportJson: JSON.stringify(data.passport ?? {}),
    accuracyM: data.accuracy_m ?? null,
    address: data.address ?? '',
  };
}

export function toObject(data: ServerObject): InfrastructureObjectEntity {
  return {
    ...editableFields(data),
    id: data.id,
    lifecycle: data.lifecycle,
    sensitivity: data.sensitivity,
    version: data.version,
    updatedAt: toIsoSeconds(data.updated_at),
    isSynthetic: data.is_synthetic,
  };
}

/** The public projection omits author, internal sensitivity, lifecycle, and inspection records. */
export function toPublicObject({ id, geometry, properties }: PublicFeature): InfrastructureObjectEntity {
  return {
    id,
    code: properties.code ?? '',
    name: properties.name,
    description: properties.description ?? '',
    categoryId: properties.category_id,
    regionId: properties.region_id,
    districtId: properties.district_id,
    geometryJson: JSON.stringify(geometry),
    operationalStatus: properties.operational_status,
    lifecycle: 'published',
    sensitivity: 'public',
    version: 1,
    passportJson: JSON.stringify(properties.passport ?? {}),
    accuracyM: properties.accuracy_m ?? null,
    address: properties.address ?? '',
    updatedAt: toIsoSeconds(properties.updated_at),
    isSynthetic: properties.is_synthetic,
  };
}

/** The object as it will look once the queued edit is accepted. */
export function applyQueuedEdit(
  base: InfrastructureObjectEntity | null,
  op: SyncOperationEntity
): InfrastructureObjectEntity | null {
  try {
    const payload = JSON.parse(op.payloadJson) as ObjectPayload;
    return {
      lifecycle: 'draft',
      sensitivity: 'internal',
      version: 1,
      isSynthetic: true,
      ...base,
      ...editableFields(payload),
      ...(payload.sensitivity && { sensitivity: payload.sensitivity }),
      id: op.objectId ?? '',
      updatedAt: op.createdAt,
    };
  } catch {
    return base;
  }
}
