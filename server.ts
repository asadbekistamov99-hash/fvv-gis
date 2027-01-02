/**
 * Preview server for Google AI Studio: one JSON file, demo objects, no authenticator codes.
 * The site's real API is services/api (on Vercel through api/index.py).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';
const ROOT_DIR = process.cwd();
const DATA_DIR = path.resolve(ROOT_DIR, '.fvv-data');
const STORE_PATH = path.join(DATA_DIR, 'store.json');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');

// Signing secret lives in memory when not provided by environment.
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

function resolveGoogleClientId(): string | null {
  const fromEnv = (process.env.GOOGLE_CLIENT_ID || '').trim();
  if (fromEnv) return fromEnv;
  try {
    const cfgPath = path.resolve(ROOT_DIR, 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { oAuthClientId?: string };
      const fromCfg = typeof cfg.oAuthClientId === 'string' ? cfg.oAuthClientId.trim() : '';
      if (fromCfg) return fromCfg;
    }
  } catch {
    // Ignore missing/unreadable Firebase config.
  }
  return null;
}

const GOOGLE_CLIENT_ID = resolveGoogleClientId();
const ENV_ADMIN_LOGIN = (process.env.ADMIN_LOGIN || '').trim().toLowerCase() || 'admin';
const ENV_ADMIN_PASSWORD = (process.env.ADMIN_PASSWORD || '').trim();
const SUPER_ADMIN_EMAILS = new Set(
  (process.env.SUPER_ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
);
const ACCESS_TTL_MS = 30 * 60 * 1000;
const REFRESH_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const ALLOWED_UPLOAD_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'text/plain',
]);

const LOGIN_RE = /^[a-z0-9][a-z0-9._-]{2,39}$/i;
const PHONE_RE = /^\+998\d{9}$/;
const EMPLOYEE_ROLES = new Set([
  'verified_employee',
  'infrastructure_inspector',
  'data_reviewer',
  'regional_supervisor',
  'system_administrator',
  'super_administrator',
]);
const REVIEWER_ROLES = new Set([
  'data_reviewer',
  'regional_supervisor',
  'system_administrator',
  'super_administrator',
]);
const SUPERVISOR_ROLES = new Set([
  'regional_supervisor',
  'system_administrator',
  'super_administrator',
]);
const ADMIN_ROLES = new Set(['system_administrator', 'super_administrator']);
const ASSIGNABLE_ROLES = new Set([
  'verified_employee',
  'infrastructure_inspector',
  'data_reviewer',
  'regional_supervisor',
  'system_administrator',
]);
const REGION_CENTERS: Record<string, [number, number]> = {
  'UZ-AN': [40.782, 72.344],
  'UZ-BU': [39.775, 64.421],
  'UZ-FA': [40.386, 71.786],
  'UZ-JI': [40.115, 67.84],
  'UZ-NG': [40.998, 71.673],
  'UZ-NW': [40.103, 65.379],
  'UZ-QA': [38.861, 65.788],
  'UZ-QR': [42.46, 59.61],
  'UZ-SA': [39.66, 66.974],
  'UZ-SI': [40.489, 68.77],
  'UZ-SU': [37.224, 67.278],
  'UZ-TK': [41.299, 69.24],
  'UZ-TO': [41.45, 69.38],
  'UZ-XO': [41.553, 60.63],
};

interface StoredUser {
  id: string;
  login: string | null;
  email: string | null;
  google_sub: string | null;
  phone: string | null;
  full_name: string;
  password_hash: string | null;
  role: string;
  employee_status: string | null;
  organization_id: string | null;
  region_id: string | null;
  district_id: string | null;
  policy_epoch: number;
  is_active: boolean;
  is_synthetic: boolean;
  is_bootstrap_admin?: boolean;
  created_at: string;
  updated_at: string;
}

interface StoredVerification {
  id: string;
  user_id: string;
  department: string;
  organization_name: string;
  verification_reference: string | null;
  status: 'pending' | 'approved' | 'rejected';
  created_at: string;
}

interface StoredSession {
  id: string;
  user_id: string;
  device_id: string;
  refresh_hash: string;
  expires_at: string;
  revoked: boolean;
}

interface StoredOrganization {
  id: string;
  name: string;
  region_id: string | null;
  is_synthetic: boolean;
}

interface StoredObject {
  id: string;
  code: string;
  name: string;
  description: string | null;
  category_id: string;
  region_id: string;
  district_id: string | null;
  geometry: unknown;
  operational_status: string;
  lifecycle: string;
  sensitivity: string;
  passport: Record<string, unknown>;
  accuracy_m: number | null;
  address: string | null;
  version: number;
  updated_at: string;
  created_by: string;
  is_synthetic: boolean;
  is_public_published: boolean;
  archived: boolean;
}

interface StoredInspection {
  id: string;
  object_id: string;
  inspector_id: string;
  inspector_name: string;
  condition: string;
  operational_status: string;
  notes: string;
  next_inspection_date: string | null;
  inspected_at: string;
  idempotency_key: string | null;
}

interface StoredRoute {
  id: string;
  destination_object_id: string;
  destination_name: string;
  requested_by: string;
  requested_by_name: string;
  region_id: string;
  geometry: { type: 'LineString'; coordinates: [number, number][] };
  steps: { name: string; distance_m: number; duration_s: number; maneuver: Record<string, unknown> }[];
  distance_m: number;
  duration_s: number;
  status: 'requested' | 'approved' | 'withdrawn';
  approved_by_name: string | null;
  expires_at: string | null;
  source_date: string;
  created_at: string;
}

interface StoredReport {
  id: string;
  user_id: string;
  category: string;
  description: string;
  geometry: unknown;
  contact_information: string | null;
  region_id: string | null;
  status: string;
  resolution: string | null;
  is_synthetic: boolean;
  reported_at: string | null;
  created_at: string;
  updated_at: string;
  idempotency_key: string | null;
}

interface StoredNotification {
  id: string;
  user_id: string | null;
  title: string;
  body: string;
  kind: string;
  target_id: string | null;
  is_public: boolean;
  read_at: string | null;
  created_at: string;
}

interface StoredAttachment {
  id: string;
  object_id: string | null;
  report_id: string | null;
  filename: string;
  mime_type: string;
  stored_name: string;
  size_bytes: number;
  scan_status: 'clean';
  uploaded_by: string;
  sha256: string;
  created_at: string;
}

interface StoredBatchOp {
  operation_id: string;
  user_id: string;
  result:
    | { status: 'success'; data: ReturnType<typeof serializeObject> }
    | { status: 'conflict' | 'rejected'; error: { status_code: number; detail: unknown } };
}

interface StoreData {
  organizations: StoredOrganization[];
  users: StoredUser[];
  verifications: StoredVerification[];
  sessions: StoredSession[];
  objects: StoredObject[];
  inspections: StoredInspection[];
  routes: StoredRoute[];
  reports: StoredReport[];
  notifications: StoredNotification[];
  attachments: StoredAttachment[];
  batch_ops: StoredBatchOp[];
}

function nowIso(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPassword(password: string, stored: string | null): boolean {
  if (!stored) return false;
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hex] = parts;
  try {
    const actual = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(hex, 'hex');
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function signAccessToken(user: StoredUser, sessionId: string): string {
  const payload = {
    sub: user.id,
    sid: sessionId,
    role: user.role,
    epoch: user.policy_epoch,
    exp: Date.now() + ACCESS_TTL_MS,
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyAccessToken(token: string): { sub: string; sid: string; exp: number } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as {
      sub?: string;
      sid?: string;
      exp?: number;
    };
    if (!parsed.sub || !parsed.sid || typeof parsed.exp !== 'number' || parsed.exp < Date.now()) {
      return null;
    }
    return { sub: parsed.sub, sid: parsed.sid, exp: parsed.exp };
  } catch {
    return null;
  }
}

function isStrongPassword(password: string, minLen = 8): boolean {
  return password.length >= minLen && /\p{L}/u.test(password) && /\d/.test(password);
}

function generateTempPassword(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(12);
  let out = 'F';
  for (let i = 0; i < 10; i++) out += alphabet[bytes[i] % alphabet.length];
  return `${out}7`;
}

function haversineMeters(a: [number, number], b: [number, number]): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(b[1] - a[1]);
  const dLon = toRad(b[0] - a[0]);
  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const h =
    sinLat * sinLat + Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * sinLon * sinLon;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function geometryAnchor(geometry: unknown): [number, number] | null {
  const g = geometry as { type?: string; coordinates?: unknown } | null;
  if (!g || !Array.isArray(g.coordinates)) return null;
  if (g.type === 'Point' && g.coordinates.length >= 2) {
    const [lon, lat] = g.coordinates as number[];
    return Number.isFinite(lon) && Number.isFinite(lat) ? [lon, lat] : null;
  }
  if (g.type === 'LineString' && Array.isArray(g.coordinates[0])) {
    const [lon, lat] = g.coordinates[0] as number[];
    return Number.isFinite(lon) && Number.isFinite(lat) ? [lon, lat] : null;
  }
  if (
    g.type === 'Polygon' &&
    Array.isArray(g.coordinates[0]) &&
    Array.isArray((g.coordinates[0] as unknown[])[0])
  ) {
    const [lon, lat] = (g.coordinates[0] as number[][])[0];
    return Number.isFinite(lon) && Number.isFinite(lat) ? [lon, lat] : null;
  }
  return null;
}

function seedStore(): StoreData {
  const ts = nowIso();
  const orgs: StoredOrganization[] = [
    { id: 'org-fvv-tashkent', name: 'FVV Toshkent shahar boshqarmasi', region_id: 'UZ-TK', is_synthetic: true },
    { id: 'org-fvv-navoi', name: 'FVV Navoiy viloyati boshqarmasi', region_id: 'UZ-NW', is_synthetic: true },
    { id: 'org-water-dispatch', name: 'Suv ta’minoti dispetcherlik xizmati', region_id: null, is_synthetic: true },
  ];

  const samples: Array<[string, string, string, string, string, number, number, string, string]> = [
    ['HYD-NW-001', 'Navoiy markaziy gidrant №1', 'fire_hydrant', 'UZ-NW', 'working', 65.3792, 40.1035, 'Islom Karimov ko‘chasi, Navoiy', 'DN100, bosim 420 kPa'],
    ['HYD-NW-002', 'Navoiy Zarafshon yo‘li gidranti', 'fire_hydrant', 'UZ-NW', 'working', 65.3621, 40.0942, 'Zarafshon ko‘chasi, Navoiy', 'DN100, yer osti gidranti'],
    ['PMP-NW-001', 'Navoiy shimoliy nasos stansiyasi', 'pumping_station', 'UZ-NW', 'working', 65.3915, 40.1184, 'G‘alaba shoh ko‘chasi, Navoiy', '2 ta asosiy nasos agregati'],
    ['EWS-NW-001', 'Navoiy favqulodda suv havzasi', 'emergency_water_source', 'UZ-NW', 'under_maintenance', 65.3510, 40.0850, 'Janubiy sanoat hududi, Navoiy', 'Rejali profilaktika ishlari'],
    ['HYD-TK-001', 'Toshkent Amir Temur gidranti', 'fire_hydrant', 'UZ-TK', 'working', 69.2797, 41.3111, 'Amir Temur shoh ko‘chasi, Toshkent', 'DN100, bosim 460 kPa'],
    ['HYD-TK-002', 'Chilonzor gidrant №14', 'fire_hydrant', 'UZ-TK', 'faulty', 69.2036, 41.2752, 'Chilonzor 9-mavze, Toshkent', 'Klapan ta’mirga muhtoj'],
    ['SUB-TK-001', 'Yunusobod podstansiyasi', 'substation', 'UZ-TK', 'working', 69.2889, 41.3656, 'Yunusobod tumani, Toshkent', '110/10 kV podstansiya'],
    ['HYD-SA-001', 'Samarqand Registon gidranti', 'fire_hydrant', 'UZ-SA', 'working', 66.9750, 39.6542, 'Registon maydoni yaqinida', 'DN100, yong‘in suv tarmog‘i'],
    ['HYD-BU-001', 'Buxoro markaziy gidrant №4', 'fire_hydrant', 'UZ-BU', 'working', 64.4217, 39.7747, 'Mustaqillik ko‘chasi, Buxoro', 'DN100, bosim 390 kPa'],
    ['HYD-FA-001', 'Farg‘ona markaziy gidranti', 'fire_hydrant', 'UZ-FA', 'working', 71.7864, 40.3864, 'Al-Farg‘oniy ko‘chasi, Farg‘ona', 'DN100, ishchi holatda'],
    ['HYD-AN-001', 'Andijon Bobur ko‘chasi gidranti', 'fire_hydrant', 'UZ-AN', 'working', 72.3442, 40.7821, 'Bobur shoh ko‘chasi, Andijon', 'DN100, tekshirilgan'],
    ['HYD-NG-001', 'Namangan markaziy gidranti', 'fire_hydrant', 'UZ-NG', 'working', 71.6726, 40.9983, 'Navoiy ko‘chasi, Namangan', 'DN100, ishchi holatda'],
    ['HYD-QR-001', 'Nukus markaziy gidrant №2', 'fire_hydrant', 'UZ-QR', 'working', 59.6103, 42.4602, 'Do‘stlik guzari, Nukus', 'DN100, ishchi holatda'],
    ['HYD-XO-001', 'Urganch markaziy gidranti', 'fire_hydrant', 'UZ-XO', 'working', 60.6305, 41.5534, 'Al-Xorazmiy ko‘chasi, Urganch', 'DN100, ishchi holatda'],
    ['HYD-QA-001', 'Qarshi markaziy gidranti', 'fire_hydrant', 'UZ-QA', 'working', 65.7885, 38.8606, 'Islom Karimov ko‘chasi, Qarshi', 'DN100, ishchi holatda'],
    ['HYD-SU-001', 'Termiz markaziy gidranti', 'fire_hydrant', 'UZ-SU', 'working', 67.2783, 37.2242, 'At-Termiziy ko‘chasi, Termiz', 'DN100, ishchi holatda'],
    ['HYD-JI-001', 'Jizzax markaziy gidranti', 'fire_hydrant', 'UZ-JI', 'working', 67.8422, 40.1158, 'Sharof Rashidov ko‘chasi, Jizzax', 'DN100, ishchi holatda'],
    ['HYD-SI-001', 'Guliston markaziy gidranti', 'fire_hydrant', 'UZ-SI', 'working', 68.7700, 40.4897, 'Sayxun ko‘chasi, Guliston', 'DN100, ishchi holatda'],
  ];

  const objects: StoredObject[] = samples.map(([code, name, cat, region, status, lon, lat, address, notes], i) => ({
    id: `obj-seed-${String(i + 1).padStart(3, '0')}`,
    code,
    name,
    description: notes,
    category_id: cat,
    region_id: region,
    district_id: null,
    geometry: { type: 'Point', coordinates: [lon, lat] },
    operational_status: status,
    lifecycle: 'published',
    sensitivity: 'public',
    passport: { notes, material: 'Cho‘yan', nominal_pressure_kpa: cat === 'fire_hydrant' ? 400 : null },
    accuracy_m: 5,
    address,
    version: 1,
    updated_at: ts,
    created_by: 'system',
    is_synthetic: true,
    is_public_published: true,
    archived: false,
  }));

  return {
    organizations: orgs,
    users: [],
    verifications: [],
    sessions: [],
    objects,
    inspections: [],
    routes: [],
    reports: [],
    notifications: [
      {
        id: 'notif-welcome',
        user_id: null,
        title: 'FVV GIS tizimiga xush kelibsiz',
        body: 'Xarita orqali obyektlarni ko‘rish, murojaat yuborish va gidrantlargacha marshrut tuzish mumkin.',
        kind: 'system',
        target_id: null,
        is_public: true,
        read_at: null,
        created_at: ts,
      },
    ],
    attachments: [],
    batch_ops: [],
  };
}

function ensureDirs(): void {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true, mode: 0o700 });
}

function loadStore(): StoreData {
  ensureDirs();
  if (fs.existsSync(STORE_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8')) as Partial<StoreData>;
      const fallback = seedStore();
      return {
        organizations: Array.isArray(parsed.organizations) && parsed.organizations.length ? parsed.organizations : fallback.organizations,
        users: Array.isArray(parsed.users) ? parsed.users : [],
        verifications: Array.isArray(parsed.verifications) ? parsed.verifications : [],
        sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
        objects: Array.isArray(parsed.objects) ? parsed.objects : fallback.objects,
        inspections: Array.isArray(parsed.inspections) ? parsed.inspections : [],
        routes: Array.isArray(parsed.routes) ? parsed.routes : [],
        reports: Array.isArray(parsed.reports) ? parsed.reports : [],
        notifications: Array.isArray(parsed.notifications) ? parsed.notifications : fallback.notifications,
        attachments: Array.isArray(parsed.attachments) ? parsed.attachments : [],
        batch_ops: Array.isArray(parsed.batch_ops) ? parsed.batch_ops : [],
      };
    } catch {
      // Corrupt store file falls back to a clean seed state.
    }
  }
  const seeded = seedStore();
  saveStore(seeded);
  return seeded;
}

function saveStore(data: StoreData): void {
  ensureDirs();
  const tmp = `${STORE_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, STORE_PATH);
}

const store = loadStore();

// If ADMIN_PASSWORD is configured in environment, it always overrides/seeds the admin account.
function applyEnvAdmin(): void {
  if (!ENV_ADMIN_PASSWORD) return;
  const ts = nowIso();
  const existing = store.users.find((u) => u.login?.toLowerCase() === ENV_ADMIN_LOGIN);
  if (existing) {
    existing.password_hash = hashPassword(ENV_ADMIN_PASSWORD);
    existing.role = 'super_administrator';
    existing.employee_status = 'verified';
    existing.is_active = true;
    existing.updated_at = ts;
  } else {
    store.users.push({
      id: crypto.randomUUID(),
      login: ENV_ADMIN_LOGIN,
      email: null,
      google_sub: null,
      phone: null,
      full_name: 'Administrator',
      password_hash: hashPassword(ENV_ADMIN_PASSWORD),
      role: 'super_administrator',
      employee_status: 'verified',
      organization_id: null,
      region_id: null,
      district_id: null,
      policy_epoch: 1,
      is_active: true,
      is_synthetic: false,
      is_bootstrap_admin: false,
      created_at: ts,
      updated_at: ts,
    });
  }
  saveStore(store);
}

applyEnvAdmin();

function hasAnyAdmin(): boolean {
  return store.users.some((u) => u.is_active && ADMIN_ROLES.has(u.role) && u.employee_status === 'verified');
}

function isBootstrapRequired(): boolean {
  // Otherwise whoever opens a new site first would become its administrator.
  return process.env.ALLOW_ADMIN_SETUP === 'true' && !ENV_ADMIN_PASSWORD && !hasAnyAdmin();
}

function serializeUser(u: StoredUser) {
  return {
    id: u.id,
    login: u.login,
    email: u.email,
    phone: u.phone,
    full_name: u.full_name,
    role: u.role,
    employee_status: u.employee_status,
    organization_id: u.organization_id,
    region_id: u.region_id,
    district_id: u.district_id,
    policy_epoch: u.policy_epoch,
    is_synthetic: u.is_synthetic,
  };
}

function serializeListedUser(u: StoredUser) {
  const isVerifiedEmp = EMPLOYEE_ROLES.has(u.role) && u.employee_status === 'verified';
  return {
    ...serializeUser(u),
    is_active: u.is_active,
    assignments_complete: true,
    assignments: isVerifiedEmp
      ? [
          {
            region_id: u.region_id,
            district_id: u.district_id,
            organization_id: u.organization_id,
            max_sensitivity: ADMIN_ROLES.has(u.role) ? 'restricted' : 'internal',
            categories: [],
            assigned_object_ids: [],
          },
        ]
      : [],
  };
}

function serializeObject(o: StoredObject) {
  return {
    id: o.id,
    code: o.code,
    name: o.name,
    description: o.description,
    category_id: o.category_id,
    region_id: o.region_id,
    district_id: o.district_id,
    geometry: o.geometry,
    operational_status: o.operational_status,
    lifecycle: o.lifecycle,
    sensitivity: o.sensitivity,
    passport: o.passport,
    accuracy_m: o.accuracy_m,
    address: o.address,
    version: o.version,
    updated_at: o.updated_at,
    is_synthetic: o.is_synthetic,
  };
}

function isEmployee(u: StoredUser): boolean {
  return u.is_active && EMPLOYEE_ROLES.has(u.role) && u.employee_status === 'verified';
}

function isAdmin(u: StoredUser): boolean {
  return isEmployee(u) && ADMIN_ROLES.has(u.role);
}

function isReviewer(u: StoredUser): boolean {
  return isEmployee(u) && REVIEWER_ROLES.has(u.role);
}

function isSupervisor(u: StoredUser): boolean {
  return isEmployee(u) && SUPERVISOR_ROLES.has(u.role);
}

function inRegionScope(u: StoredUser, regionId: string | null): boolean {
  if (isAdmin(u)) return true;
  if (!u.region_id) return true;
  return u.region_id === regionId;
}

function createSessionResponse(user: StoredUser, deviceId = 'web') {
  const sessionId = crypto.randomUUID();
  const refreshToken = crypto.randomBytes(32).toString('base64url');
  store.sessions.push({
    id: sessionId,
    user_id: user.id,
    device_id: String(deviceId || 'web').slice(0, 64),
    refresh_hash: hashToken(refreshToken),
    expires_at: new Date(Date.now() + REFRESH_TTL_MS).toISOString(),
    revoked: false,
  });
  // Keep session list tidy
  if (store.sessions.length > 500) {
    store.sessions = store.sessions.filter((s) => !s.revoked && Date.parse(s.expires_at) > Date.now());
  }
  saveStore(store);
  return {
    access_token: signAccessToken(user, sessionId),
    refresh_token: refreshToken,
    user: serializeUser(user),
  };
}

function revokeUserSessions(userId: string): void {
  for (const s of store.sessions) {
    if (s.user_id === userId) s.revoked = true;
  }
}

function detailError(res: Response, status: number, code: string, message: string, extra?: Record<string, unknown>) {
  res.status(status).json({ detail: { code, message, ...extra } });
}

interface AuthRequest extends Request {
  authUser?: StoredUser;
  authSessionId?: string;
}

function requireAuth(req: AuthRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    detailError(res, 401, 'UNAUTHORIZED', 'Authorization required');
    return;
  }
  const token = header.slice(7).trim();
  const claims = verifyAccessToken(token);
  if (!claims) {
    detailError(res, 401, 'INVALID_TOKEN', 'Session expired or invalid');
    return;
  }
  const user = store.users.find((u) => u.id === claims.sub && u.is_active);
  const sess = store.sessions.find((s) => s.id === claims.sid && !s.revoked && s.user_id === claims.sub);
  if (!user || !sess || Date.parse(sess.expires_at) < Date.now()) {
    detailError(res, 401, 'SESSION_ENDED', 'Session is no longer active');
    return;
  }
  req.authUser = user;
  req.authSessionId = sess.id;
  next();
}

function requireEmployee(req: AuthRequest, res: Response, next: NextFunction): void {
  requireAuth(req, res, () => {
    if (!req.authUser || !isEmployee(req.authUser)) {
      detailError(res, 403, 'FORBIDDEN', 'Verified employee access required');
      return;
    }
    next();
  });
}

function requireAdmin(req: AuthRequest, res: Response, next: NextFunction): void {
  requireAuth(req, res, () => {
    if (!req.authUser || !isAdmin(req.authUser)) {
      detailError(res, 403, 'FORBIDDEN', 'Administrator access required');
      return;
    }
    next();
  });
}

// Simple in-memory rate limiter for auth endpoints
const attempts = new Map<string, number[]>();
function checkRateLimit(key: string, maxPerMin = 15): boolean {
  const now = Date.now();
  const recent = (attempts.get(key) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= maxPerMin) {
    attempts.set(key, recent);
    return false;
  }
  recent.push(now);
  attempts.set(key, recent);
  return true;
}

function parseMultipart(req: Request): Promise<{ fields: Record<string, string>; file?: { filename: string; contentType: string; data: Buffer } }> {
  return new Promise((resolve, reject) => {
    const contentType = req.headers['content-type'] || '';
    const match = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType);
    if (!match) {
      reject(new Error('Invalid multipart boundary'));
      return;
    }
    const boundary = `--${match[1] || match[2]}`;
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_UPLOAD_BYTES + 64 * 1024) {
        reject(new Error('FILE_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('error', reject);
    req.on('end', () => {
      const buf = Buffer.concat(chunks);
      const boundaryBuf = Buffer.from(boundary);
      const fields: Record<string, string> = {};
      let file: { filename: string; contentType: string; data: Buffer } | undefined;
      let start = buf.indexOf(boundaryBuf);
      while (start !== -1) {
        start += boundaryBuf.length;
        if (buf.subarray(start, start + 2).toString() === '--') break;
        if (buf.subarray(start, start + 2).toString() === '\r\n') start += 2;
        const next = buf.indexOf(boundaryBuf, start);
        if (next === -1) break;
        let part = buf.subarray(start, next);
        if (part.length >= 2 && part[part.length - 2] === 13 && part[part.length - 1] === 10) {
          part = part.subarray(0, part.length - 2);
        }
        const headerEnd = part.indexOf(Buffer.from('\r\n\r\n'));
        if (headerEnd !== -1) {
          const headersRaw = part.subarray(0, headerEnd).toString('utf8');
          const content = part.subarray(headerEnd + 4);
          const nameMatch = /name="([^"]+)"/i.exec(headersRaw);
          const fileMatch = /filename="([^"]*)"/i.exec(headersRaw);
          const typeMatch = /content-type:\s*([^\r\n;]+)/i.exec(headersRaw);
          if (nameMatch) {
            if (fileMatch) {
              file = {
                filename: path.basename(fileMatch[1] || 'file').slice(0, 120),
                contentType: (typeMatch?.[1] || 'application/octet-stream').trim().toLowerCase(),
                data: content,
              };
            } else {
              fields[nameMatch[1]] = content.toString('utf8');
            }
          }
        }
        start = next;
      }
      resolve({ fields, file });
    });
  });
}

function safeUploadPath(storedName: string): string | null {
  const safeName = path.basename(storedName);
  const resolved = path.resolve(UPLOADS_DIR, safeName);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) return null;
  return resolved;
}

const OSRM_URL = (process.env.OSRM_URL || 'https://routing.openstreetmap.de/routed-car').replace(/\/+$/, '');
const MAX_DISTANCE_TO_ROAD_M = 1000;

class RoutingError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

/** Distances come only from real road data; without it the caller gets an error, never an estimate. */
async function askOsrm<T extends { code?: string }>(
  service: 'route' | 'table',
  points: [number, number][],
  params: Record<string, string>
): Promise<T> {
  const coordinates = points.map(([lon, lat]) => `${lon},${lat}`).join(';');
  try {
    const response = await fetch(
      `${OSRM_URL}/${service}/v1/driving/${coordinates}?${new URLSearchParams(params)}`,
      { signal: AbortSignal.timeout(10_000) }
    );
    if (!response.ok && response.status !== 400) throw new Error(`HTTP ${response.status}`);
    return (await response.json()) as T;
  } catch {
    throw new RoutingError(503, 'ROUTING_UNAVAILABLE', 'Yo‘l masofasini hisoblash xizmati hozir mavjud emas.');
  }
}

async function roadRoute(origin: [number, number], dest: [number, number]) {
  interface Step {
    name?: string;
    distance: number;
    duration: number;
    maneuver?: Record<string, unknown>;
  }
  const result = await askOsrm<{
    code?: string;
    routes?: {
      geometry: { type: 'LineString'; coordinates: [number, number][] };
      distance: number;
      duration: number;
      legs: { steps?: Step[] }[];
    }[];
  }>('route', [origin, dest], {
    overview: 'full',
    geometries: 'geojson',
    steps: 'true',
    radiuses: `${MAX_DISTANCE_TO_ROAD_M};${MAX_DISTANCE_TO_ROAD_M}`,
  });
  const route = result.code === 'Ok' ? result.routes?.[0] : undefined;
  if (!route) {
    throw new RoutingError(422, 'NO_ROAD', 'Bu nuqtalar orasida avtomobil yo‘li topilmadi');
  }
  return {
    geometry: route.geometry,
    steps: route.legs.flatMap((leg) =>
      (leg.steps ?? []).map((step) => ({
        name: step.name ?? '',
        distance_m: step.distance,
        duration_s: step.duration,
        maneuver: step.maneuver ?? {},
      }))
    ),
    distance_m: route.distance,
    duration_s: route.duration,
    source_date: 'unknown',
  };
}

async function roadDistances(origin: [number, number], places: [number, number][]) {
  const result = await askOsrm<{
    code?: string;
    sources?: { distance: number }[];
    destinations?: { distance: number }[];
    distances?: (number | null)[][];
    durations?: (number | null)[][];
  }>('table', [origin, ...places], {
    sources: '0',
    destinations: places.map((_, i) => i + 1).join(';'),
    annotations: 'distance,duration',
  });
  const onRoad = (result.sources?.[0]?.distance ?? Infinity) <= MAX_DISTANCE_TO_ROAD_M;
  return places.map((_, i) => {
    const distance = result.distances?.[0]?.[i];
    const duration = result.durations?.[0]?.[i];
    const offRoad = (result.destinations?.[i]?.distance ?? Infinity) > MAX_DISTANCE_TO_ROAD_M;
    if (!onRoad || offRoad || distance == null || duration == null) return null;
    return { distance_m: distance, duration_s: duration };
  });
}

function sendRoutingError(res: Response, err: unknown): void {
  if (err instanceof RoutingError) detailError(res, err.status, err.code, err.message);
  else detailError(res, 500, 'SERVER_ERROR', 'Unexpected routing error');
}

function createApiRouter(): express.Router {
  const api = express.Router();
  api.use(express.json({ limit: '2mb' }));

  // Public configuration
  api.get('/public/config', (_req, res) => {
    res.json({
      synthetic_accounts_enabled: false,
      live_intake_enabled: true,
      google_client_id: GOOGLE_CLIENT_ID,
      bootstrap_required: isBootstrapRequired(),
    });
  });

  api.get('/public/registration/organizations', (_req, res) => {
    const items = store.organizations.map((o) => ({ id: o.id, name: o.name }));
    res.json({ items, total: items.length });
  });

  api.get('/public/gis/objects', (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 5000, 1), 5000);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const publicObjs = store.objects.filter((o) => !o.archived && o.is_public_published && o.sensitivity === 'public');
    const slice = publicObjs.slice(offset, offset + limit).map((o) => {
      const publicPassport: Record<string, string | number | boolean> = {};
      if (o.passport && typeof o.passport === 'object') {
        for (const [key, val] of Object.entries(o.passport)) {
          if (key === 'schema_version' || key === 'pressure_unit') continue;
          if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
            publicPassport[key] = val;
          }
        }
      }
      return {
        id: o.id,
        geometry: o.geometry,
        properties: {
          code: o.code,
          name: o.name,
          description: o.description,
          category_id: o.category_id,
          region_id: o.region_id,
          district_id: o.district_id,
          operational_status: o.operational_status,
          accuracy_m: o.accuracy_m,
          address: o.address,
          passport: publicPassport,
          updated_at: o.updated_at,
          is_synthetic: o.is_synthetic,
        },
      };
    });
    res.json({ features: slice, total: publicObjs.length });
  });

  api.post('/public/directions', async (req, res) => {
    const origin = req.body?.origin as { lat?: number; lon?: number } | undefined;
    const dest = req.body?.destination as { lat?: number; lon?: number } | undefined;
    if (
      !origin || !dest ||
      !Number.isFinite(origin.lat) || !Number.isFinite(origin.lon) ||
      !Number.isFinite(dest.lat) || !Number.isFinite(dest.lon)
    ) {
      detailError(res, 422, 'INVALID_COORDS', 'Valid origin and destination required');
      return;
    }
    try {
      res.json(await roadRoute([origin.lon!, origin.lat!], [dest.lon!, dest.lat!]));
    } catch (err) {
      sendRoutingError(res, err);
    }
  });

  api.post('/public/road-distances', async (req, res) => {
    const isPlace = (p: { lat?: number; lon?: number } | undefined) =>
      Boolean(p) && Number.isFinite(p!.lat) && Number.isFinite(p!.lon);
    const origin = req.body?.origin as { lat: number; lon: number } | undefined;
    const destinations = (Array.isArray(req.body?.destinations) ? req.body.destinations : []) as {
      lat: number;
      lon: number;
    }[];
    if (!isPlace(origin) || destinations.length < 1 || destinations.length > 10 || !destinations.every(isPlace)) {
      detailError(res, 422, 'INVALID_COORDS', 'Valid origin and 1-10 destinations required');
      return;
    }
    try {
      res.json({
        items: await roadDistances([origin!.lon, origin!.lat], destinations.map((d) => [d.lon, d.lat])),
      });
    } catch (err) {
      sendRoutingError(res, err);
    }
  });

  // One-time first-run administrator setup (locks permanently once claimed or if ADMIN_PASSWORD env var is set)
  api.post('/auth/bootstrap-admin', (req, res) => {
    if (!checkRateLimit(`bootstrap:${req.ip}`, 10)) {
      detailError(res, 429, 'RATE_LIMITED', 'Too many attempts');
      return;
    }
    if (!isBootstrapRequired()) {
      detailError(res, 403, 'BOOTSTRAP_LOCKED', 'Administrator account is already configured');
      return;
    }
    const login = String(req.body?.login || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const fullName = String(req.body?.full_name || 'Administrator').trim().slice(0, 120) || 'Administrator';
    if (!LOGIN_RE.test(login)) {
      detailError(res, 422, 'INVALID_LOGIN', 'Login must be 3-40 Latin letters, digits, dots, or hyphens');
      return;
    }
    if (!isStrongPassword(password, 6)) {
      detailError(res, 422, 'WEAK_PASSWORD', 'Password must be at least 6 characters with a letter and a digit');
      return;
    }
    if (store.users.some((u) => u.login?.toLowerCase() === login)) {
      detailError(res, 409, 'LOGIN_EXISTS', 'Login already exists');
      return;
    }
    const ts = nowIso();
    const admin: StoredUser = {
      id: crypto.randomUUID(),
      login,
      email: null,
      google_sub: null,
      phone: null,
      full_name: fullName,
      password_hash: hashPassword(password),
      role: 'super_administrator',
      employee_status: 'verified',
      organization_id: null,
      region_id: null,
      district_id: null,
      policy_epoch: 1,
      is_active: true,
      is_synthetic: false,
      is_bootstrap_admin: true,
      created_at: ts,
      updated_at: ts,
    };
    store.users.push(admin);
    res.status(201).json(createSessionResponse(admin, req.body?.device_id));
  });

  // Password login for employees and administrators with strict audience separation
  api.post('/auth/login', (req, res) => {
    const login = String(req.body?.login || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const audience =
      req.body?.audience === 'admin'
        ? 'admin'
        : req.body?.audience === 'employee'
          ? 'employee'
          : null;
    if (!checkRateLimit(`login:${req.ip}:${login}`, 15)) {
      detailError(res, 429, 'RATE_LIMITED', 'Too many login attempts');
      return;
    }
    const user = store.users.find((u) => u.is_active && u.login?.toLowerCase() === login);
    if (!user || !verifyPassword(password, user.password_hash)) {
      detailError(res, 401, 'INVALID_CREDENTIALS', 'Invalid login or password');
      return;
    }
    if (audience === 'employee' && isAdmin(user)) {
      detailError(
        res,
        403,
        'ADMIN_USE_DEDICATED_LOGIN',
        'Administrator must sign in via the Admin panel button.'
      );
      return;
    }
    if (audience === 'admin' && !isAdmin(user)) {
      detailError(
        res,
        403,
        'ADMIN_ROLE_REQUIRED',
        'This sign-in is for administrators only.'
      );
      return;
    }
    res.json(createSessionResponse(user, req.body?.device_id));
  });

  // Real Google ID token login (links to admin-assigned employee accounts by verified email)
  api.post('/auth/google', async (req, res) => {
    if (!GOOGLE_CLIENT_ID) {
      detailError(res, 503, 'GOOGLE_NOT_CONFIGURED', 'Google sign-in is not configured on this server');
      return;
    }
    const credential = String(req.body?.credential || '');
    if (!credential) {
      detailError(res, 422, 'MISSING_CREDENTIAL', 'Google credential is required');
      return;
    }
    try {
      const verifyRes = await fetch(
        `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`
      );
      if (!verifyRes.ok) {
        detailError(res, 401, 'INVALID_GOOGLE_TOKEN', 'Google token verification failed');
        return;
      }
      const claims = (await verifyRes.json()) as {
        aud?: string;
        iss?: string;
        sub?: string;
        email?: string;
        email_verified?: string | boolean;
        name?: string;
      };
      const issOk = claims.iss === 'https://accounts.google.com' || claims.iss === 'accounts.google.com';
      const verified = claims.email_verified === true || claims.email_verified === 'true';
      if (!issOk || claims.aud !== GOOGLE_CLIENT_ID || !verified || !claims.sub || !claims.email) {
        detailError(res, 401, 'INVALID_GOOGLE_TOKEN', 'Google token claims rejected');
        return;
      }
      const verifiedEmail = claims.email.trim().toLowerCase();
      const isPrimaryAdminEmail = SUPER_ADMIN_EMAILS.has(verifiedEmail);
      let user = store.users.find((u) => u.google_sub === claims.sub);
      let changed = false;
      const ts = nowIso();
      if (!user) {
        const byEmail = store.users.find((u) => u.email?.toLowerCase() === verifiedEmail);
        if (byEmail) {
          if (byEmail.google_sub && byEmail.google_sub !== claims.sub) {
            detailError(res, 409, 'GOOGLE_ACCOUNT_CONFLICT', 'This email is already linked to another Google account.');
            return;
          }
          byEmail.google_sub = claims.sub;
          byEmail.email = verifiedEmail;
          byEmail.updated_at = ts;
          user = byEmail;
          changed = true;
        } else {
          user = {
            id: crypto.randomUUID(),
            login: null,
            email: verifiedEmail,
            google_sub: claims.sub,
            phone: null,
            full_name: (claims.name || (isPrimaryAdminEmail ? 'Bosh administrator' : verifiedEmail.split('@')[0])).slice(0, 120),
            password_hash: null,
            role: isPrimaryAdminEmail ? 'super_administrator' : 'citizen',
            employee_status: isPrimaryAdminEmail ? 'verified' : 'none',
            organization_id: null,
            region_id: null,
            district_id: null,
            policy_epoch: 1,
            is_active: true,
            is_synthetic: false,
            is_bootstrap_admin: isPrimaryAdminEmail,
            created_at: ts,
            updated_at: ts,
          };
          store.users.push(user);
          changed = true;
        }
      }
      if (isPrimaryAdminEmail) {
        if (
          user.role !== 'super_administrator' ||
          user.employee_status !== 'verified' ||
          !user.is_active ||
          user.email !== verifiedEmail
        ) {
          user.role = 'super_administrator';
          user.employee_status = 'verified';
          user.is_active = true;
          user.email = verifiedEmail;
          user.updated_at = ts;
          changed = true;
        }
      }
      if (!user.is_active) {
        detailError(res, 403, 'ACCOUNT_SUSPENDED', 'Account is suspended');
        return;
      }
      if (isAdmin(user) && !isPrimaryAdminEmail) {
        detailError(
          res,
          403,
          'ADMIN_USE_DEDICATED_LOGIN',
          'Administrator must sign in via the Admin panel button.'
        );
        return;
      }
      if (changed) saveStore(store);
      res.json(createSessionResponse(user, req.body?.device_id));
    } catch {
      detailError(res, 502, 'GOOGLE_VERIFY_ERROR', 'Could not reach Google verification service');
    }
  });

  // Self-registration closed: employees receive accounts from an administrator only
  api.post('/auth/register', (_req, res) => {
    detailError(
      res,
      403,
      'REGISTRATION_CLOSED',
      'Employee accounts are created by an administrator.'
    );
  });

  api.post('/auth/refresh', (req, res) => {
    const refreshToken = String(req.body?.refresh_token || '');
    if (!refreshToken) {
      detailError(res, 401, 'INVALID_TOKEN', 'Refresh token required');
      return;
    }
    const hash = hashToken(refreshToken);
    const sess = store.sessions.find((s) => s.refresh_hash === hash);
    if (!sess || sess.revoked || Date.parse(sess.expires_at) < Date.now()) {
      detailError(res, 401, 'SESSION_ENDED', 'Refresh token expired or revoked');
      return;
    }
    const user = store.users.find((u) => u.id === sess.user_id && u.is_active);
    if (!user) {
      sess.revoked = true;
      saveStore(store);
      detailError(res, 401, 'ACCOUNT_INACTIVE', 'Account not active');
      return;
    }
    const newRefresh = crypto.randomBytes(32).toString('base64url');
    sess.refresh_hash = hashToken(newRefresh);
    sess.expires_at = new Date(Date.now() + REFRESH_TTL_MS).toISOString();
    saveStore(store);
    res.json({
      access_token: signAccessToken(user, sess.id),
      refresh_token: newRefresh,
      user: serializeUser(user),
    });
  });

  api.post('/auth/logout', requireAuth, (req: AuthRequest, res) => {
    const sess = store.sessions.find((s) => s.id === req.authSessionId);
    if (sess) sess.revoked = true;
    saveStore(store);
    res.json({ ok: true });
  });

  // Current user
  api.get('/users/me', requireAuth, (req: AuthRequest, res) => {
    res.json(serializeUser(req.authUser!));
  });

  api.patch('/users/me', requireAuth, (req: AuthRequest, res) => {
    const fullName = String(req.body?.full_name || '').trim();
    if (fullName.length < 2) {
      detailError(res, 422, 'INVALID_NAME', 'Full name must be at least 2 characters');
      return;
    }
    req.authUser!.full_name = fullName.slice(0, 120);
    req.authUser!.updated_at = nowIso();
    saveStore(store);
    res.json(serializeUser(req.authUser!));
  });

  api.post('/users/me/password', requireAuth, (req: AuthRequest, res) => {
    const current = String(req.body?.current_password || '');
    const nextPwd = String(req.body?.new_password || '');
    if (!verifyPassword(current, req.authUser!.password_hash)) {
      detailError(res, 403, 'INVALID_PASSWORD', 'Current password is incorrect');
      return;
    }
    if (!isStrongPassword(nextPwd, 8)) {
      detailError(res, 422, 'WEAK_PASSWORD', 'New password must be at least 8 characters with a letter and a digit');
      return;
    }
    req.authUser!.password_hash = hashPassword(nextPwd);
    req.authUser!.policy_epoch += 1;
    req.authUser!.updated_at = nowIso();
    for (const s of store.sessions) {
      if (s.user_id === req.authUser!.id && s.id !== req.authSessionId) s.revoked = true;
    }
    saveStore(store);
    res.json({ ok: true });
  });

  api.delete('/users/me', requireAuth, (req: AuthRequest, res) => {
    req.authUser!.is_active = false;
    req.authUser!.updated_at = nowIso();
    revokeUserSessions(req.authUser!.id);
    saveStore(store);
    res.json({ ok: true });
  });

  // Organizations
  api.get('/organizations', requireEmployee, (_req, res) => {
    res.json({ items: store.organizations });
  });

  // Admin endpoints
  api.get('/admin/users', requireAdmin, (_req, res) => {
    res.json({ items: store.users.map(serializeListedUser) });
  });

  api.get('/admin/employee-verifications', requireAdmin, (_req, res) => {
    const items = store.verifications
      .filter((v) => v.status === 'pending')
      .map((v) => ({
        id: v.id,
        user_id: v.user_id,
        department: v.department,
        organization_name: v.organization_name,
        verification_reference: v.verification_reference,
      }));
    res.json({ items });
  });

  api.post('/admin/users', requireAdmin, (req: AuthRequest, res) => {
    const login = String(req.body?.login || '').trim().toLowerCase();
    const rawPassword = req.body?.password ? String(req.body.password) : '';
    const email = req.body?.email ? String(req.body.email).trim().toLowerCase() : null;
    const fullName = String(req.body?.full_name || '').trim();
    const phone = req.body?.phone ? String(req.body.phone).trim() : null;
    const department = String(req.body?.department || '').trim();
    const role = String(req.body?.role || 'verified_employee');
    const regionId = req.body?.region_id ? String(req.body.region_id).trim() : null;
    const organizationId = req.body?.organization_id ? String(req.body.organization_id).trim() : null;
    const reference = req.body?.reference ? String(req.body.reference).trim() : null;

    if (!LOGIN_RE.test(login)) {
      detailError(res, 422, 'INVALID_LOGIN', 'Invalid login format');
      return;
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      detailError(res, 422, 'INVALID_EMAIL', 'Invalid email format');
      return;
    }
    if (fullName.length < 2) {
      detailError(res, 422, 'INVALID_NAME', 'Full name must be at least 2 characters');
      return;
    }
    if (phone && !PHONE_RE.test(phone)) {
      detailError(res, 422, 'INVALID_PHONE', 'Phone must match +998XXXXXXXXX');
      return;
    }
    if (!ASSIGNABLE_ROLES.has(role)) {
      detailError(res, 422, 'INVALID_ROLE', 'Invalid employee role');
      return;
    }
    if (role === 'system_administrator' && req.authUser!.role !== 'super_administrator') {
      detailError(res, 403, 'FORBIDDEN', 'Only super administrator can assign administrator role');
      return;
    }
    if (rawPassword && !isStrongPassword(rawPassword, 6)) {
      detailError(res, 422, 'WEAK_PASSWORD', 'Password must be at least 6 characters with a letter and a digit');
      return;
    }
    if (store.users.some((u) => u.login?.toLowerCase() === login)) {
      detailError(res, 409, 'LOGIN_EXISTS', 'Login already exists');
      return;
    }
    if (email && store.users.some((u) => u.is_active && u.email?.toLowerCase() === email)) {
      detailError(res, 409, 'EMAIL_EXISTS', 'Email is already assigned to another account');
      return;
    }
    const temporaryPassword = rawPassword ? null : generateTempPassword();
    const passwordToHash = rawPassword || temporaryPassword!;
    const ts = nowIso();
    const user: StoredUser = {
      id: crypto.randomUUID(),
      login,
      email,
      google_sub: null,
      phone,
      full_name: fullName.slice(0, 120),
      password_hash: hashPassword(passwordToHash),
      role,
      employee_status: 'verified',
      organization_id: organizationId && store.organizations.some((o) => o.id === organizationId) ? organizationId : null,
      region_id: regionId && REGION_CENTERS[regionId] ? regionId : null,
      district_id: null,
      policy_epoch: 1,
      is_active: true,
      is_synthetic: false,
      created_at: ts,
      updated_at: ts,
    };
    store.users.push(user);
    if (department || reference) {
      const org = store.organizations.find((o) => o.id === user.organization_id);
      store.verifications.push({
        id: crypto.randomUUID(),
        user_id: user.id,
        department: department.slice(0, 120),
        organization_name: org?.name || '',
        verification_reference: reference ? reference.slice(0, 160) : null,
        status: 'approved',
        created_at: ts,
      });
    }
    saveStore(store);
    res.status(201).json({
      id: user.id,
      login: user.login,
      temporary_password: temporaryPassword,
    });
  });

  api.post('/admin/employee-verifications/:id/approve', requireAdmin, (req: AuthRequest, res) => {
    const v = store.verifications.find((item) => item.id === req.params.id && item.status === 'pending');
    if (!v) {
      detailError(res, 404, 'NOT_FOUND', 'Verification request not found');
      return;
    }
    const role = String(req.body?.role || 'verified_employee');
    if (!ASSIGNABLE_ROLES.has(role) || (role === 'system_administrator' && req.authUser!.role !== 'super_administrator')) {
      detailError(res, 403, 'FORBIDDEN', 'Role assignment not allowed');
      return;
    }
    const user = store.users.find((u) => u.id === v.user_id);
    if (!user) {
      detailError(res, 404, 'NOT_FOUND', 'User not found');
      return;
    }
    v.status = 'approved';
    if (req.body?.reference) v.verification_reference = String(req.body.reference).slice(0, 160);
    user.role = role;
    user.employee_status = 'verified';
    user.policy_epoch += 1;
    user.updated_at = nowIso();
    store.notifications.unshift({
      id: crypto.randomUUID(),
      user_id: user.id,
      title: 'Xodim arizangiz tasdiqlandi',
      body: `Sizga ${role} roli tayinlandi.`,
      kind: 'system',
      target_id: null,
      is_public: false,
      read_at: null,
      created_at: nowIso(),
    });
    saveStore(store);
    res.json({ ok: true });
  });

  api.post('/admin/employee-verifications/:id/reject', requireAdmin, (req, res) => {
    const v = store.verifications.find((item) => item.id === req.params.id && item.status === 'pending');
    if (!v) {
      detailError(res, 404, 'NOT_FOUND', 'Verification request not found');
      return;
    }
    const user = store.users.find((u) => u.id === v.user_id);
    v.status = 'rejected';
    if (user) {
      user.employee_status = 'rejected';
      user.policy_epoch += 1;
      user.updated_at = nowIso();
    }
    saveStore(store);
    res.json({ ok: true });
  });

  api.post('/admin/users/:id/roles', requireAdmin, (req: AuthRequest, res) => {
    const user = store.users.find((u) => u.id === req.params.id && u.is_active);
    if (!user) {
      detailError(res, 404, 'NOT_FOUND', 'User not found');
      return;
    }
    const role = String(req.body?.role || '');
    if (!ASSIGNABLE_ROLES.has(role) || (role === 'system_administrator' && req.authUser!.role !== 'super_administrator')) {
      detailError(res, 403, 'FORBIDDEN', 'Role assignment not allowed');
      return;
    }
    if (user.role === 'super_administrator' && req.authUser!.id !== user.id) {
      detailError(res, 403, 'FORBIDDEN', 'Cannot modify super administrator');
      return;
    }
    user.role = role;
    if ('region_id' in req.body) user.region_id = req.body.region_id || null;
    if ('organization_id' in req.body) user.organization_id = req.body.organization_id || null;
    user.policy_epoch += 1;
    user.updated_at = nowIso();
    saveStore(store);
    res.json(serializeListedUser(user));
  });

  api.post('/admin/users/:id/password', requireAdmin, (req: AuthRequest, res) => {
    const user = store.users.find((u) => u.id === req.params.id && u.is_active);
    if (!user || !user.login) {
      detailError(res, 404, 'NOT_FOUND', 'Employee login not found');
      return;
    }
    if (user.role === 'super_administrator' && req.authUser!.role !== 'super_administrator') {
      detailError(res, 403, 'FORBIDDEN', 'Cannot reset super administrator password');
      return;
    }
    const temp = generateTempPassword();
    user.password_hash = hashPassword(temp);
    user.policy_epoch += 1;
    user.updated_at = nowIso();
    revokeUserSessions(user.id);
    saveStore(store);
    res.json({ login: user.login, temporary_password: temp });
  });

  api.post('/admin/users/:id/suspend', requireAdmin, (req: AuthRequest, res) => {
    const user = store.users.find((u) => u.id === req.params.id);
    if (!user) {
      detailError(res, 404, 'NOT_FOUND', 'User not found');
      return;
    }
    if (user.id === req.authUser!.id || user.role === 'super_administrator') {
      detailError(res, 403, 'FORBIDDEN', 'Cannot suspend this account');
      return;
    }
    user.is_active = false;
    user.policy_epoch += 1;
    user.updated_at = nowIso();
    revokeUserSessions(user.id);
    saveStore(store);
    res.json({ ok: true });
  });

  // Sync grant & batch
  api.post('/sync/grant', requireEmployee, (_req, res) => {
    const now = Date.now();
    res.json({
      server_time: new Date(now).toISOString(),
      expires_at: new Date(now + 7 * 24 * 60 * 60 * 1000).toISOString(),
    });
  });

  api.post('/sync/batch', requireEmployee, (req: AuthRequest, res) => {
    const user = req.authUser!;
    const operations = Array.isArray(req.body?.operations) ? req.body.operations : [];
    const results = operations.map((op: {
      operation_id?: string;
      action?: string;
      object_id?: string | null;
      expected_version?: number | null;
      data?: Record<string, unknown>;
    }) => {
      const opId = String(op.operation_id || crypto.randomUUID());
      const prev = store.batch_ops.find((b) => b.operation_id === opId && b.user_id === user.id);
      if (prev) return prev.result;

      const data = op.data || {};
      let result: StoredBatchOp['result'];
      if (op.action === 'create') {
        if (user.role === 'data_reviewer') {
          result = { status: 'rejected', error: { status_code: 403, detail: { code: 'FORBIDDEN', message: 'Reviewers cannot create objects' } } };
        } else {
          const regionId = String(data.region_id || user.region_id || 'UZ-TK');
          if (!inRegionScope(user, regionId)) {
            result = { status: 'rejected', error: { status_code: 403, detail: { code: 'OUT_OF_SCOPE', message: 'Outside assigned region' } } };
          } else {
            const obj: StoredObject = {
              id: crypto.randomUUID(),
              code: String(data.code || `OBJ-${Date.now().toString().slice(-5)}`).slice(0, 64),
              name: String(data.name || '').trim().slice(0, 200),
              description: data.description ? String(data.description).slice(0, 2000) : '',
              category_id: String(data.category_id || 'other'),
              region_id: regionId,
              district_id: data.district_id ? String(data.district_id) : null,
              geometry: data.geometry,
              operational_status: String(data.operational_status || 'unknown'),
              lifecycle: 'draft',
              sensitivity: String(data.sensitivity || 'internal'),
              passport: (data.passport && typeof data.passport === 'object' ? data.passport : {}) as Record<string, unknown>,
              accuracy_m: typeof data.accuracy_m === 'number' ? data.accuracy_m : null,
              address: data.address ? String(data.address).slice(0, 240) : null,
              version: 1,
              updated_at: nowIso(),
              created_by: user.id,
              is_synthetic: Boolean(data.is_synthetic),
              is_public_published: false,
              archived: false,
            };
            store.objects.push(obj);
            result = { status: 'success', data: serializeObject(obj) };
          }
        }
      } else {
        const obj = store.objects.find((o) => o.id === op.object_id && !o.archived);
        if (!obj) {
          result = { status: 'rejected', error: { status_code: 404, detail: { code: 'NOT_FOUND', message: 'Object not found' } } };
        } else if (!inRegionScope(user, obj.region_id) || user.role === 'data_reviewer') {
          result = { status: 'rejected', error: { status_code: 403, detail: { code: 'FORBIDDEN', message: 'Not allowed to edit this object' } } };
        } else if (typeof op.expected_version === 'number' && obj.version !== op.expected_version) {
          result = {
            status: 'conflict',
            error: {
              status_code: 409,
              detail: { code: 'VERSION_CONFLICT', message: 'Object was modified', current: serializeObject(obj) },
            },
          };
        } else {
          if (typeof data.code === 'string') obj.code = data.code.slice(0, 64);
          if (typeof data.name === 'string') obj.name = data.name.slice(0, 200);
          if (typeof data.description === 'string') obj.description = data.description.slice(0, 2000);
          if (typeof data.category_id === 'string') obj.category_id = data.category_id;
          if (typeof data.region_id === 'string') obj.region_id = data.region_id;
          if ('district_id' in data) obj.district_id = data.district_id ? String(data.district_id) : null;
          if (data.geometry) obj.geometry = data.geometry;
          if (typeof data.operational_status === 'string') obj.operational_status = data.operational_status;
          if (data.passport && typeof data.passport === 'object') obj.passport = data.passport as Record<string, unknown>;
          if ('accuracy_m' in data) obj.accuracy_m = typeof data.accuracy_m === 'number' ? data.accuracy_m : null;
          if ('address' in data) obj.address = data.address ? String(data.address).slice(0, 240) : null;
          if (typeof data.sensitivity === 'string' && obj.lifecycle !== 'published') obj.sensitivity = data.sensitivity;
          obj.version += 1;
          obj.updated_at = nowIso();
          result = { status: 'success', data: serializeObject(obj) };
        }
      }

      store.batch_ops.push({ operation_id: opId, user_id: user.id, result });
      return result;
    });
    saveStore(store);
    res.json({ results });
  });

  // Infrastructure objects
  api.get('/infrastructure', requireEmployee, (req: AuthRequest, res) => {
    const user = req.authUser!;
    const limit = Math.min(Math.max(Number(req.query.limit) || 500, 1), 500);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const visible = store.objects.filter((o) => !o.archived && inRegionScope(user, o.region_id));
    res.json({ items: visible.slice(offset, offset + limit).map(serializeObject), total: visible.length });
  });

  function transitionObject(
    req: AuthRequest,
    res: Response,
    targetLifecycle: string,
    requiresReviewer: boolean
  ) {
    const user = req.authUser!;
    const obj = store.objects.find((o) => o.id === req.params.id && !o.archived);
    if (!obj) {
      detailError(res, 404, 'NOT_FOUND', 'Object not found');
      return;
    }
    if (!inRegionScope(user, obj.region_id) || (requiresReviewer && !isReviewer(user))) {
      detailError(res, 403, 'FORBIDDEN', 'Not permitted for this action');
      return;
    }
    if (typeof req.body?.expected_version === 'number' && obj.version !== req.body.expected_version) {
      detailError(res, 409, 'VERSION_CONFLICT', 'Object was modified', { current: serializeObject(obj) });
      return;
    }
    obj.lifecycle = targetLifecycle;
    obj.version += 1;
    obj.updated_at = nowIso();
    saveStore(store);
    res.json(serializeObject(obj));
  }

  api.post('/infrastructure/:id/submit', requireEmployee, (req: AuthRequest, res) =>
    transitionObject(req, res, 'submitted', false)
  );
  api.post('/infrastructure/:id/review', requireEmployee, (req: AuthRequest, res) =>
    transitionObject(req, res, 'under_review', true)
  );
  api.post('/approvals/:id/approve', requireEmployee, (req: AuthRequest, res) =>
    transitionObject(req, res, 'approved', true)
  );
  api.post('/approvals/:id/requires-correction', requireEmployee, (req: AuthRequest, res) =>
    transitionObject(req, res, 'requires_correction', true)
  );
  api.post('/infrastructure/:id/publish', requireEmployee, (req: AuthRequest, res) =>
    transitionObject(req, res, 'published', true)
  );

  api.post('/infrastructure/:id/publish-public', requireEmployee, (req: AuthRequest, res) => {
    const user = req.authUser!;
    if (!isReviewer(user)) {
      detailError(res, 403, 'FORBIDDEN', 'Reviewer access required');
      return;
    }
    const obj = store.objects.find((o) => o.id === req.params.id && !o.archived);
    if (!obj) {
      detailError(res, 404, 'NOT_FOUND', 'Object not found');
      return;
    }
    obj.is_public_published = true;
    obj.sensitivity = 'public';
    obj.lifecycle = 'published';
    obj.updated_at = nowIso();
    saveStore(store);
    res.json({ ok: true });
  });

  api.delete('/infrastructure/:id', requireEmployee, (req: AuthRequest, res) => {
    const user = req.authUser!;
    const obj = store.objects.find((o) => o.id === req.params.id && !o.archived);
    if (!obj) {
      detailError(res, 404, 'NOT_FOUND', 'Object not found');
      return;
    }
    if (!isSupervisor(user) || !inRegionScope(user, obj.region_id)) {
      detailError(res, 403, 'FORBIDDEN', 'Supervisor access required to archive');
      return;
    }
    if (typeof req.body?.expected_version === 'number' && obj.version !== req.body.expected_version) {
      detailError(res, 409, 'VERSION_CONFLICT', 'Object was modified', { current: serializeObject(obj) });
      return;
    }
    obj.archived = true;
    obj.is_public_published = false;
    obj.version += 1;
    obj.updated_at = nowIso();
    saveStore(store);
    res.json(serializeObject(obj));
  });

  // Inspections
  api.get('/inspections', requireEmployee, (req: AuthRequest, res) => {
    const user = req.authUser!;
    const allowedIds = new Set(store.objects.filter((o) => !o.archived && inRegionScope(user, o.region_id)).map((o) => o.id));
    res.json({ items: store.inspections.filter((i) => allowedIds.has(i.object_id)) });
  });

  api.get('/infrastructure/:id/inspections', requireEmployee, (req: AuthRequest, res) => {
    const obj = store.objects.find((o) => o.id === req.params.id && !o.archived);
    if (!obj || !inRegionScope(req.authUser!, obj.region_id)) {
      detailError(res, 404, 'NOT_FOUND', 'Object not found');
      return;
    }
    res.json({ items: store.inspections.filter((i) => i.object_id === obj.id) });
  });

  api.post('/inspections', requireEmployee, (req: AuthRequest, res) => {
    const user = req.authUser!;
    const key = String(req.headers['idempotency-key'] || '').trim() || null;
    if (key) {
      const existing = store.inspections.find((i) => i.idempotency_key === key && i.inspector_id === user.id);
      if (existing) {
        res.json(existing);
        return;
      }
    }
    const obj = store.objects.find((o) => o.id === req.body?.object_id && !o.archived);
    if (!obj || !inRegionScope(user, obj.region_id)) {
      detailError(res, 404, 'NOT_FOUND', 'Object not found');
      return;
    }
    const row: StoredInspection = {
      id: crypto.randomUUID(),
      object_id: obj.id,
      inspector_id: user.id,
      inspector_name: user.full_name,
      condition: String(req.body?.condition || 'good'),
      operational_status: String(req.body?.operational_status || obj.operational_status),
      notes: String(req.body?.notes || '').slice(0, 2000),
      next_inspection_date: req.body?.next_inspection_date || null,
      inspected_at: req.body?.inspected_at || nowIso(),
      idempotency_key: key,
    };
    store.inspections.unshift(row);
    obj.operational_status = row.operational_status;
    obj.updated_at = nowIso();
    saveStore(store);
    res.status(201).json(row);
  });

  // Routes
  api.get('/routes', requireEmployee, (req: AuthRequest, res) => {
    const user = req.authUser!;
    const items = store.routes.filter(
      (r) => r.requested_by === user.id || (isSupervisor(user) && inRegionScope(user, r.region_id))
    );
    res.json({ items });
  });

  api.post('/routes', requireEmployee, async (req: AuthRequest, res) => {
    const user = req.authUser!;
    const obj = store.objects.find((o) => o.id === req.body?.destination_object_id && !o.archived);
    if (!obj) {
      detailError(res, 404, 'NOT_FOUND', 'Destination object not found');
      return;
    }
    const origin = geometryAnchor(req.body?.origin);
    const dest = geometryAnchor(obj.geometry);
    if (!origin || !dest) {
      detailError(res, 422, 'INVALID_COORDS', 'Valid origin and destination coordinates required');
      return;
    }
    let geom: Awaited<ReturnType<typeof roadRoute>>;
    try {
      geom = await roadRoute(origin, dest);
    } catch (err) {
      sendRoutingError(res, err);
      return;
    }
    const route: StoredRoute = {
      id: crypto.randomUUID(),
      destination_object_id: obj.id,
      destination_name: obj.name,
      requested_by: user.id,
      requested_by_name: user.full_name,
      region_id: obj.region_id,
      ...geom,
      status: 'requested',
      approved_by_name: null,
      expires_at: null,
      created_at: nowIso(),
    };
    store.routes.unshift(route);
    saveStore(store);
    res.status(201).json(route);
  });

  api.post('/routes/:id/:decision', requireEmployee, (req: AuthRequest, res) => {
    const user = req.authUser!;
    const decision = req.params.decision;
    if (decision !== 'approve' && decision !== 'withdraw') {
      detailError(res, 404, 'NOT_FOUND', 'Unknown decision');
      return;
    }
    const route = store.routes.find((r) => r.id === req.params.id);
    if (!route) {
      detailError(res, 404, 'NOT_FOUND', 'Route not found');
      return;
    }
    if (!isSupervisor(user) || !inRegionScope(user, route.region_id)) {
      detailError(res, 403, 'FORBIDDEN', 'Supervisor access required');
      return;
    }
    route.status = decision === 'approve' ? 'approved' : 'withdrawn';
    route.approved_by_name = user.full_name;
    route.expires_at = decision === 'approve' ? new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString() : null;
    saveStore(store);
    res.json(route);
  });

  // Citizen reports
  api.get('/reports/my', requireAuth, (req: AuthRequest, res) => {
    const mine = store.reports.filter((r) => r.user_id === req.authUser!.id);
    res.json({ items: mine, total: mine.length });
  });

  api.get('/reports', requireEmployee, (req: AuthRequest, res) => {
    const user = req.authUser!;
    if (!isSupervisor(user)) {
      detailError(res, 403, 'FORBIDDEN', 'Supervisor access required');
      return;
    }
    const items = store.reports.filter((r) => inRegionScope(user, r.region_id));
    res.json({ items, total: items.length });
  });

  api.post('/reports', requireAuth, (req: AuthRequest, res) => {
    const user = req.authUser!;
    const key = String(req.headers['idempotency-key'] || '').trim() || null;
    if (key) {
      const existing = store.reports.find((r) => r.idempotency_key === key && r.user_id === user.id);
      if (existing) {
        res.json(existing);
        return;
      }
    }
    const ts = nowIso();
    const report: StoredReport = {
      id: crypto.randomUUID(),
      user_id: user.id,
      category: String(req.body?.category || 'other').slice(0, 64),
      description: String(req.body?.description || '').trim().slice(0, 2000),
      geometry: req.body?.geometry || null,
      contact_information: req.body?.contact_information || req.body?.contact_phone || null,
      region_id: req.body?.region_id || null,
      status: 'received',
      resolution: null,
      is_synthetic: Boolean(req.body?.is_synthetic),
      reported_at: req.body?.reported_at || ts,
      created_at: ts,
      updated_at: ts,
      idempotency_key: key,
    };
    store.reports.unshift(report);
    saveStore(store);
    res.status(201).json(report);
  });

  api.patch('/reports/:id', requireEmployee, (req: AuthRequest, res) => {
    const user = req.authUser!;
    const report = store.reports.find((r) => r.id === req.params.id);
    if (!report || !isSupervisor(user) || !inRegionScope(user, report.region_id)) {
      detailError(res, 404, 'NOT_FOUND', 'Report not found');
      return;
    }
    if (typeof req.body?.status === 'string') report.status = req.body.status;
    if ('resolution' in req.body) report.resolution = req.body.resolution ? String(req.body.resolution).slice(0, 2000) : null;
    report.updated_at = nowIso();
    store.notifications.unshift({
      id: crypto.randomUUID(),
      user_id: report.user_id,
      title: 'Murojaatingiz yangilandi',
      body: report.resolution || `Holat: ${report.status}`,
      kind: 'report_update',
      target_id: report.id,
      is_public: false,
      read_at: null,
      created_at: nowIso(),
    });
    saveStore(store);
    res.json(report);
  });

  // Notifications
  api.get('/notifications', requireAuth, (req: AuthRequest, res) => {
    const user = req.authUser!;
    const items = store.notifications.filter(
      (n) => n.user_id === user.id || n.is_public || (n.user_id === null && isEmployee(user))
    );
    res.json({ items: items.slice(0, 100) });
  });

  api.post('/notifications/:id/read', requireAuth, (req: AuthRequest, res) => {
    const n = store.notifications.find((item) => item.id === req.params.id);
    if (n && (n.user_id === req.authUser!.id || n.is_public)) {
      n.read_at = nowIso();
      saveStore(store);
    }
    res.json({ ok: true });
  });

  // Attachments
  api.post('/attachments', requireAuth, async (req: AuthRequest, res) => {
    try {
      const { fields, file } = await parseMultipart(req);
      if (!file || !file.data.length) {
        detailError(res, 422, 'MISSING_FILE', 'File is required');
        return;
      }
      if (file.data.length > MAX_UPLOAD_BYTES) {
        detailError(res, 413, 'FILE_TOO_LARGE', 'File exceeds 5MB limit');
        return;
      }
      if (!ALLOWED_UPLOAD_TYPES.has(file.contentType)) {
        detailError(res, 422, 'UNSUPPORTED_FILE', 'Only JPEG, PNG, WebP, PDF, and plain text files are allowed');
        return;
      }
      const objectId = fields.object_id || null;
      const reportId = fields.report_id || null;
      if (!objectId && !reportId) {
        detailError(res, 422, 'MISSING_OWNER', 'object_id or report_id is required');
        return;
      }
      if (objectId && !isEmployee(req.authUser!)) {
        detailError(res, 403, 'FORBIDDEN', 'Employee access required for object attachments');
        return;
      }
      if (reportId) {
        const rep = store.reports.find((r) => r.id === reportId);
        if (!rep || (rep.user_id !== req.authUser!.id && !isSupervisor(req.authUser!))) {
          detailError(res, 403, 'FORBIDDEN', 'Not allowed to attach file to this report');
          return;
        }
      }
      const sha256 = crypto.createHash('sha256').update(file.data).digest('hex');
      const dup = store.attachments.find(
        (a) => a.sha256 === sha256 && a.object_id === objectId && a.report_id === reportId
      );
      if (dup) {
        res.json({ id: dup.id, filename: dup.filename, scan_status: dup.scan_status });
        return;
      }
      const id = crypto.randomUUID();
      const storedName = `${id}.bin`;
      const target = safeUploadPath(storedName);
      if (!target) {
        detailError(res, 500, 'STORAGE_ERROR', 'Invalid storage path');
        return;
      }
      fs.writeFileSync(target, file.data, { mode: 0o600 });
      const record: StoredAttachment = {
        id,
        object_id: objectId,
        report_id: reportId,
        filename: file.filename,
        mime_type: file.contentType,
        stored_name: storedName,
        size_bytes: file.data.length,
        scan_status: 'clean',
        uploaded_by: req.authUser!.id,
        sha256,
        created_at: nowIso(),
      };
      store.attachments.push(record);
      saveStore(store);
      res.status(201).json({ id: record.id, filename: record.filename, scan_status: record.scan_status });
    } catch (err) {
      const msg = err instanceof Error && err.message === 'FILE_TOO_LARGE' ? 413 : 422;
      detailError(res, msg, 'UPLOAD_FAILED', 'Could not store uploaded file');
    }
  });

  api.get('/reports/:id/attachments', requireAuth, (req: AuthRequest, res) => {
    const rep = store.reports.find((r) => r.id === req.params.id);
    if (!rep || (rep.user_id !== req.authUser!.id && !isSupervisor(req.authUser!))) {
      detailError(res, 404, 'NOT_FOUND', 'Report not found');
      return;
    }
    res.json({
      items: store.attachments
        .filter((a) => a.report_id === rep.id)
        .map((a) => ({ id: a.id, filename: a.filename, scan_status: a.scan_status })),
    });
  });

  api.get('/infrastructure/:id/attachments', requireEmployee, (req: AuthRequest, res) => {
    const obj = store.objects.find((o) => o.id === req.params.id && !o.archived);
    if (!obj || !inRegionScope(req.authUser!, obj.region_id)) {
      detailError(res, 404, 'NOT_FOUND', 'Object not found');
      return;
    }
    res.json({
      items: store.attachments
        .filter((a) => a.object_id === obj.id)
        .map((a) => ({ id: a.id, filename: a.filename, scan_status: a.scan_status })),
    });
  });

  api.get('/attachments/:id/download', requireAuth, (req: AuthRequest, res) => {
    const att = store.attachments.find((a) => a.id === req.params.id);
    if (!att) {
      detailError(res, 404, 'NOT_FOUND', 'Attachment not found');
      return;
    }
    if (att.object_id && !isEmployee(req.authUser!)) {
      detailError(res, 403, 'FORBIDDEN', 'Forbidden');
      return;
    }
    if (att.report_id) {
      const rep = store.reports.find((r) => r.id === att.report_id);
      if (!rep || (rep.user_id !== req.authUser!.id && !isSupervisor(req.authUser!))) {
        detailError(res, 403, 'FORBIDDEN', 'Forbidden');
        return;
      }
    }
    const target = safeUploadPath(att.stored_name);
    if (!target || !fs.existsSync(target)) {
      detailError(res, 404, 'NOT_FOUND', 'File missing');
      return;
    }
    res.setHeader('Content-Type', att.mime_type);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `attachment; filename="${att.filename.replace(/["\\\r\n]/g, '_')}"`);
    res.sendFile(target);
  });

  return api;
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  const apiRouter = createApiRouter();
  app.use('/api/v1', apiRouter);
  app.use('/api', (_req, res) => {
    res.status(404).json({ detail: { code: 'NOT_FOUND', message: 'API endpoint not found' } });
  });

  if (!IS_PROD) {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.use((_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`FVV GIS server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
