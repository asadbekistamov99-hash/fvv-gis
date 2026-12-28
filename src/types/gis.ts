export type AppLocale = 'uz' | 'ru' | 'en';

export interface GeoPoint {
  lat: number;
  lon: number;
}

export interface GeoBounds {
  northLat: number;
  southLat: number;
  eastLon: number;
  westLon: number;
}

export interface MapViewport {
  centerLat: number;
  centerLon: number;
  zoom: number;
}

export const DEFAULT_VIEWPORT: MapViewport = {
  centerLat: 41.35,
  centerLon: 64.55,
  zoom: 1.0,
};

export type ParsedGeometry =
  | { type: 'Point'; point: GeoPoint }
  | { type: 'LineString'; points: GeoPoint[] }
  | { type: 'Polygon'; rings: GeoPoint[][] }
  | { type: 'MultiLineString'; lines: GeoPoint[][] }
  | { type: 'MultiPolygon'; polygons: GeoPoint[][][] };

export type SimpleGeometry = Exclude<ParsedGeometry, { type: 'MultiLineString' | 'MultiPolygon' }>;

export interface RegionEntity {
  id: string;
  nameUz: string;
  nameRu: string;
  nameEn: string;
  centerLat: number;
  centerLon: number;
}

export interface CategoryEntity {
  id: string;
  nameUz: string;
  nameRu: string;
  nameEn: string;
  geometryTypesCsv: string;
  iconName: string;
  colorHex: string;
}

export interface UserAccountEntity {
  id: string;
  /** Employees and administrators sign in with it; citizens use Google and have none. */
  login: string | null;
  email: string | null;
  /** A contact number the employee gave; nobody has verified it. */
  phone: string | null;
  fullName: string;
  role: string;
  employeeStatus: string | null;
  organizationId: string | null;
  regionId: string | null;
  districtId: string | null;
  department?: string | null;
  verificationReference?: string | null;
  policyEpoch: number;
  isSynthetic: boolean;
}

/** What tells two people with the same name apart. */
export function accountHandle(account: UserAccountEntity): string {
  return account.login ?? account.email ?? '';
}

export const EMPLOYEE_ROLES = new Set([
  'verified_employee',
  'regional_supervisor',
  'infrastructure_inspector',
  'data_reviewer',
  'system_administrator',
  'super_administrator',
]);

export const REVIEWER_ROLES = new Set([
  'data_reviewer',
  'regional_supervisor',
  'system_administrator',
  'super_administrator',
]);

export const SUPERVISOR_ROLES = new Set([
  'regional_supervisor',
  'system_administrator',
  'super_administrator',
]);

export const ADMIN_ROLES = new Set(['system_administrator', 'super_administrator']);

export function isAccountEmployee(acc: UserAccountEntity | null | undefined): boolean {
  return Boolean(acc && EMPLOYEE_ROLES.has(acc.role) && acc.employeeStatus === 'verified');
}

export function isAccountAdmin(acc: UserAccountEntity | null | undefined): boolean {
  return isAccountEmployee(acc) && Boolean(acc && ADMIN_ROLES.has(acc.role));
}

export function canAccountEditObjects(acc: UserAccountEntity | null | undefined): boolean {
  return isAccountEmployee(acc) && acc?.role !== 'data_reviewer';
}

/** Queued work waits for its author: another account on this device neither sees nor sends it. */
export function isOwnOperation(op: SyncOperationEntity, account: UserAccountEntity | null): boolean {
  const isReport = op.entityType === 'citizen_report' || op.entityType === 'emergency_incident';
  if (!account || (!isReport && !isAccountEmployee(account))) return false;
  return (op.ownerId ?? account.id) === account.id;
}

/** Citizens' reports of the region are handled by the same roles that decide on routes. */
export function canAccountManageReports(acc: UserAccountEntity | null | undefined): boolean {
  return canAccountApproveRoutes(acc);
}

export function canAccountReviewOrPublish(acc: UserAccountEntity | null | undefined): boolean {
  return isAccountEmployee(acc) && Boolean(acc && REVIEWER_ROLES.has(acc.role));
}

export function canAccountApproveRoutes(acc: UserAccountEntity | null | undefined): boolean {
  return isAccountEmployee(acc) && Boolean(acc && SUPERVISOR_ROLES.has(acc.role));
}

export interface InfrastructureObjectEntity {
  id: string;
  code: string;
  name: string;
  description: string;
  categoryId: string;
  regionId: string;
  districtId: string | null;
  geometryJson: string;
  operationalStatus: string;
  lifecycle: string;
  sensitivity: string;
  version: number;
  /** Absent for citizens and in copies saved before addresses were shown. */
  address?: string;
  passportJson: string;
  accuracyM: number | null;
  updatedAt: string;
  isSynthetic: boolean;
}

/** Markers of emergency reports, which are not registry objects. */
export function isIncident(objectId: string): boolean {
  return objectId.startsWith('emg-');
}

/** Lifecycles in which an object waits for a reviewer. */
export const REVIEW_LIFECYCLES = new Set(['submitted', 'under_review', 'approved']);

export interface InspectionEntity {
  id: string;
  objectId: string;
  inspectorName: string;
  condition: string;
  operationalStatus: string;
  notes: string;
  nextInspectionDate: string | null;
  inspectedAt: string;
  /** Null for one the server has. */
  syncStatus: 'queued_offline' | 'conflict' | null;
}

export interface CitizenReportEntity {
  id: string;
  userId: string;
  category: string;
  description: string;
  regionId: string | null;
  geometryJson: string | null;
  contactPhone: string | null;
  status: string;
  /** Staff's answer to the reporter. */
  resolution: string | null;
  isSynthetic: boolean;
  /** When it was written, by the reporter's clock; `createdAt` is when the server received it. */
  reportedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ApprovedRouteEntity {
  id: string;
  destinationObjectId: string;
  destinationName: string;
  requestedBy: string;
  requestedByName: string;
  geometryJson: string;
  stepsJson: string;
  distanceM: number;
  durationS: number;
  status: string;
  /** Name of the supervisor who approved it. */
  approvedBy: string | null;
  expiresAtEpochMs: number | null;
  /** Date of the road map the route was calculated on. */
  sourceDate: string;
  createdAt: string;
}

export interface SyncOperationEntity {
  operationId: string;
  entityType: string;
  action: string;
  objectId: string | null;
  objectName: string;
  expectedVersion: number | null;
  payloadJson: string;
  /** 'conflict' covers every edit the server refused, not only version conflicts. */
  status: 'pending' | 'conflict' | 'settled';
  /** Whose record this is; null for those queued before owners were recorded. */
  ownerId?: string | null;
  /** Sent at least once without an answer, so the server may already have applied it. */
  attempted?: boolean;
  /** The version to overwrite if the user keeps this edit after a version conflict. */
  serverVersion?: number | null;
  errorMessage?: string | null;
  createdAt: string;
}

export interface NotificationEntity {
  id: string;
  userId: string | null;
  title: string;
  body: string;
  kind: string;
  /** The record it is about, for notifications from the server. */
  targetId?: string | null;
  readAt: string | null;
  createdAt: string;
}

/**
 * Personal notifications go to their recipient only. Unaddressed ones are staff
 * broadcasts, except for general system messages.
 */
export function isNotificationVisibleTo(
  notification: NotificationEntity,
  account: UserAccountEntity | null
): boolean {
  if (!account) return false;
  if (notification.userId !== null) return notification.userId === account.id;
  return notification.kind === 'system' || isAccountEmployee(account);
}

export interface ObjectAttachmentEntity {
  id: string;
  objectId: string | null;
  reportId: string | null;
  filename: string;
  mimeType: string;
  uriString: string;
  scanStatus: string;
  createdAt: string;
}

export interface AppPreferences {
  locale: AppLocale;
  darkTheme: boolean;
  offlineMode: boolean;
  leaseExpiresAtMs: number;
  lastSyncAtMs: number;
}

export type RegistryGeometryType = 'POINT' | 'LINE' | 'POLYGON';

export type RegistryCategoryGroup = 'INFRASTRUCTURE' | 'HAZARDS' | 'EQUIPMENT';

export const CATEGORY_GROUP_LABEL_KEY: Record<RegistryCategoryGroup, string> = {
  INFRASTRUCTURE: 'groupInfrastructure',
  HAZARDS: 'groupHazards',
  EQUIPMENT: 'groupEquipment',
};

export function categoryGroupFromId(categoryId: string): RegistryCategoryGroup {
  if (
    categoryId === 'gas_pipeline' ||
    categoryId === 'gas_valve' ||
    categoryId === 'electrical_cable' ||
    categoryId === 'substation'
  ) {
    return 'HAZARDS';
  }
  if (
    categoryId === 'fire_hydrant' ||
    categoryId === 'pumping_station' ||
    categoryId === 'emergency_water_source'
  ) {
    return 'EQUIPMENT';
  }
  return 'INFRASTRUCTURE';
}

export type MarkerSeverity = 'OPERATIONAL' | 'MAINTENANCE' | 'FAULTY' | 'UNAVAILABLE' | 'UNKNOWN';

export function severityFromStatus(status: string): MarkerSeverity {
  switch (status) {
    case 'working':
      return 'OPERATIONAL';
    case 'under_maintenance':
      return 'MAINTENANCE';
    case 'faulty':
      return 'FAULTY';
    case 'temporarily_unavailable':
      return 'UNAVAILABLE';
    default:
      return 'UNKNOWN';
  }
}

export interface GisRegistryItem {
  id: string;
  code: string;
  name: string;
  description: string;
  categoryId: string;
  categoryName: string;
  categoryGroup: RegistryCategoryGroup;
  regionId: string;
  regionName: string;
  operationalStatus: string;
  severity: MarkerSeverity;
  lifecycle: string;
  geometryType: RegistryGeometryType;
  markerCoordinate: GeoPoint;
  parsedGeometry: ParsedGeometry;
  accuracyM: number | null;
  updatedAt: string;
  isSynthetic: boolean;
}

export interface MarkerCluster {
  id: string;
  center: GeoPoint;
  items: GisRegistryItem[];
}

export function getClusterWorstStatus(items: GisRegistryItem[]): string {
  const priority = [
    'faulty',
    'temporarily_unavailable',
    'under_maintenance',
    'not_inspected',
    'unknown',
    'working',
  ];
  for (const st of priority) {
    if (items.some((it) => it.operationalStatus === st)) return st;
  }
  return items[0]?.operationalStatus ?? 'unknown';
}

export type BaseMapType = 'standard' | 'satellite' | 'terrain';

export type MapDetailLayer = 'relief' | 'traffic' | 'transit' | 'cycling' | 'streetView';

export type AppRoute =
  | { name: 'home' }
  | { name: 'map'; findHydrant?: boolean }
  | { name: 'registry' }
  | { name: 'objectForm'; objectId: string | null; atLocation?: boolean }
  | { name: 'passport'; objectId: string }
  | { name: 'report' }
  | { name: 'myReports' }
  | { name: 'manageReports' }
  | { name: 'inspections' }
  | { name: 'routes' }
  | { name: 'sync' }
  | { name: 'notifications' }
  | { name: 'profile' }
  | { name: 'auth' }
  | { name: 'admin' };

