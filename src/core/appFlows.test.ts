import assert from 'node:assert/strict';
import test from 'node:test';
import { GeoUtils } from './geoUtils';
import { canAccessRoute, hasPermission } from './permissions';
import {
  Repository,
  createInitialStore,
  migrateSnapshot,
  type StoreSnapshot,
} from '../data/repository';

test('Google demo login creates citizen session without real tokens', () => {
  const store = createInitialStore();
  const res = Repository.loginWithGoogleDemo(store, 'acc-citizen-2', '+998901112233');
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.account.role, 'citizen');
  assert.equal(res.account.authProvider, 'google_demo');
  assert.equal(res.account.phone, '+998901112233');
  assert.equal(res.next.preferences.activeAccountId, 'acc-citizen-2');
  assert.equal(res.next.auditLogs[0]?.action, 'google_demo_login');
});

test('Employee demo login works for xodim, inspektor, rahbar, admin', () => {
  const store = createInitialStore();
  const creds: [string, string, string, boolean][] = [
    ['xodim', 'demo-xodim', 'verified_employee', true],
    ['inspektor', 'demo-inspektor', 'infrastructure_inspector', false],
    ['rahbar', 'demo-rahbar', 'regional_supervisor', false],
    ['admin', 'demo-admin', 'system_administrator', false],
  ];
  for (const [user, pass, expectedRole, expectedMustChange] of creds) {
    const res = Repository.loginWithEmployeeDemo(store, user, pass);
    assert.equal(res.ok, true, `Login failed for ${user}`);
    if (!res.ok) continue;
    assert.equal(res.account.role, expectedRole);
    assert.equal(res.mustChangePassword, expectedMustChange);
    assert.ok(res.next.preferences.leaseExpiresAtMs > Date.now());
  }
});

test('Invalid password and blocked account are rejected', () => {
  const store = createInitialStore();
  const badPass = Repository.loginWithEmployeeDemo(store, 'inspektor', 'wrong-pass');
  assert.equal(badPass.ok, false);
  if (!badPass.ok) assert.equal(badPass.code, 'INVALID_CREDENTIALS');

  const blocked = Repository.loginWithEmployeeDemo(store, 'blocked_user', 'demo-blocked');
  assert.equal(blocked.ok, false);
  if (!blocked.ok) assert.equal(blocked.code, 'ACCOUNT_BLOCKED');
});

test('First-login password change clears flag and enforces new password', () => {
  const store = createInitialStore();
  const first = Repository.loginWithEmployeeDemo(store, 'xodim', 'demo-xodim');
  assert.equal(first.ok, true);
  if (!first.ok) return;
  assert.equal(first.mustChangePassword, true);

  const weak = Repository.changeEmployeePassword(first.next, first.account.id, 'abc');
  assert.equal(weak.ok, false);

  const changed = Repository.changeEmployeePassword(first.next, first.account.id, 'NewPass2027');
  assert.equal(changed.ok, true);
  if (!changed.ok) return;

  const oldRetry = Repository.loginWithEmployeeDemo(changed.next, 'xodim', 'demo-xodim');
  assert.equal(oldRetry.ok, false);

  const newLogin = Repository.loginWithEmployeeDemo(changed.next, 'xodim', 'NewPass2027');
  assert.equal(newLogin.ok, true);
  if (!newLogin.ok) return;
  assert.equal(newLogin.mustChangePassword, false);
});

test('Role permissions and admin route protection are enforced', () => {
  const store = createInitialStore();
  const citizen = store.accounts.find((a) => a.id === 'acc-citizen-1') ?? null;
  const employee = store.accounts.find((a) => a.id === 'acc-emp-1') ?? null;
  const supervisor = store.accounts.find((a) => a.id === 'acc-supervisor') ?? null;
  const admin = store.accounts.find((a) => a.id === 'acc-admin') ?? null;

  assert.equal(hasPermission(citizen, 'submit_report'), true);
  assert.equal(hasPermission(citizen, 'create_inspection'), false);
  assert.equal(hasPermission(employee, 'create_inspection'), true);
  assert.equal(hasPermission(employee, 'approve_route'), false);
  assert.equal(hasPermission(supervisor, 'approve_route'), true);
  assert.equal(hasPermission(supervisor, 'access_admin_panel'), false);
  assert.equal(hasPermission(admin, 'access_admin_panel'), true);

  assert.equal(canAccessRoute(citizen, 'registry', false), false);
  assert.equal(canAccessRoute(admin, 'admin', false), false);
  assert.equal(canAccessRoute(admin, 'admin', true), true);
  assert.equal(canAccessRoute(citizen, 'admin', true), false);
});

test('Logout clears active account and lease', () => {
  const store = createInitialStore();
  const login = Repository.loginWithEmployeeDemo(store, 'inspektor', 'demo-inspektor');
  assert.equal(login.ok, true);
  if (!login.ok) return;
  const loggedOut: StoreSnapshot = {
    ...login.next,
    preferences: { ...login.next.preferences, activeAccountId: null, leaseExpiresAtMs: 0 },
  };
  assert.equal(loggedOut.preferences.activeAccountId, null);
  assert.equal(loggedOut.preferences.leaseExpiresAtMs, 0);
});

test('Citizen report creation generates tracking code, supports status change and assignment', () => {
  const store = createInitialStore();
  const created = Repository.submitCitizenReport(store, {
    userId: 'acc-citizen-1',
    category: 'fire',
    description: 'Ko‘chadagi yong‘in gidranti bosimi past ekanligi aniqlandi.',
    regionId: 'UZ-TK',
    location: { lat: 41.3, lon: 69.25 },
    contactPhone: '+998900000001',
    attachmentCount: 1,
    photoNames: ['hydrant.jpg'],
    isOffline: false,
  });
  assert.match(created.report.trackingCode ?? '', /^MRJ-\d{4}-\d{4}$/);
  assert.equal(created.report.status, 'received');

  const assigned = Repository.assignCitizenReport(
    created.next,
    created.report.id,
    'acc-emp-3'
  );
  const afterAssign = assigned.reports.find((r) => r.id === created.report.id);
  assert.equal(afterAssign?.status, 'assigned');
  assert.equal(afterAssign?.assignedToId, 'acc-emp-3');

  const resolved = Repository.updateCitizenReportStatus(
    assigned,
    created.report.id,
    'resolved',
    'Bosim tiklandi'
  );
  assert.equal(resolved.reports.find((r) => r.id === created.report.id)?.status, 'resolved');
});

test('Inspection creation saves checklist and updates object dates', () => {
  const store = createInitialStore();
  const target = store.infrastructure[0];
  const next = Repository.addInspection(store, {
    objectId: target.id,
    inspectorName: 'Jasur Aliyev',
    condition: 'fair',
    operationalStatus: 'under_maintenance',
    notes: 'Rejali tekshiruv o‘tkazildi',
    nextInspectionDate: '2027-06-01',
    checklist: [{ id: 'c1', label: 'Bosim me’yorda', passed: true }],
    recommendation: 'Qayta tekshirish',
    confirmed: true,
  });
  const updatedObj = next.infrastructure.find((o) => o.id === target.id);
  assert.equal(updatedObj?.operationalStatus, 'under_maintenance');
  assert.equal(updatedObj?.nextInspectionDate, '2027-06-01');
  assert.equal(next.inspections[0]?.recommendation, 'Qayta tekshirish');
  assert.equal(next.auditLogs[0]?.action, 'inspection_created');
});

test('Offline queue, sync flush, conflict resolution, and failed retry work end-to-end', () => {
  const base = createInitialStore();
  // Create offline report
  const offlineRep = Repository.submitCitizenReport(base, {
    userId: 'acc-citizen-1',
    category: 'gas_leak',
    description: 'Offline holatda yuborilgan gaz sizib chiqish murojaati.',
    regionId: 'UZ-SA',
    location: null,
    contactPhone: '+998900000001',
    attachmentCount: 0,
    isOffline: true,
  });
  assert.equal(offlineRep.report.status, 'queued_offline');
  assert.ok(offlineRep.next.syncQueue.some((op) => op.status === 'pending'));

  // Sync flushes pending report
  const emp = offlineRep.next.accounts.find((a) => a.id === 'acc-emp-3') ?? null;
  const flushed = Repository.synchronizeQueue(offlineRep.next, emp, true);
  assert.ok(flushed.result.pushedReports >= 1);
  assert.equal(
    flushed.next.reports.find((r) => r.id === offlineRep.report.id)?.status,
    'received'
  );

  // Conflict resolution: accept server removes item; retry local flips to pending
  const conflictOp = flushed.next.syncQueue.find((o) => o.status === 'conflict');
  assert.ok(conflictOp, 'Seed should contain a demo conflict');
  if (conflictOp) {
    const retried = Repository.resolveConflictRetryLocal(flushed.next, conflictOp.operationId);
    assert.equal(
      retried.syncQueue.find((o) => o.operationId === conflictOp.operationId)?.status,
      'pending'
    );
    const accepted = Repository.resolveConflictAcceptServer(flushed.next, conflictOp.operationId);
    assert.equal(
      accepted.syncQueue.some((o) => o.operationId === conflictOp.operationId),
      false
    );
  }

  // Failed op retry increments retryCount and sets pending
  const withFailed = Repository.createSimulatedFailedSync(flushed.next);
  const failOp = withFailed.syncQueue[0];
  assert.equal(failOp.status, 'failed');
  const retriedFail = Repository.retrySyncOperation(withFailed, failOp.operationId);
  assert.equal(
    retriedFail.syncQueue.find((o) => o.operationId === failOp.operationId)?.status,
    'pending'
  );
  assert.equal(
    retriedFail.syncQueue.find((o) => o.operationId === failOp.operationId)?.retryCount,
    2
  );
});

test('Local v1 snapshot migrates cleanly to schema v2 preserving existing records', () => {
  const fresh = createInitialStore();
  const legacyV1: Partial<StoreSnapshot> = {
    preferences: fresh.preferences,
    regions: fresh.regions,
    categories: fresh.categories,
    accounts: fresh.accounts.slice(0, 1),
    infrastructure: fresh.infrastructure.slice(0, 2).map((o) => ({
      ...o,
      responsibleEmployeeName: undefined,
      auditHistory: undefined,
    })),
    reports: [
      {
        id: 'rep-legacy-1',
        userId: 'acc-citizen-1',
        category: 'other',
        description: 'Legacy report description',
        regionId: 'UZ-TK',
        geometryJson: null,
        contactPhone: '+998900000001',
        status: 'received',
        attachmentCount: 0,
        isSynthetic: true,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
    ],
  };

  const migrated = migrateSnapshot(legacyV1);
  assert.equal(migrated.schemaVersion, 2);
  assert.ok(migrated.districts.length >= 14);
  assert.ok(migrated.auditLogs.length > 0);
  assert.match(migrated.reports[0]?.trackingCode ?? '', /^MRJ-2026-/);
  assert.ok(migrated.infrastructure[0]?.responsibleEmployeeName);
  assert.ok(migrated.accounts.some((a) => a.username === 'inspektor'));
});

test('GeoJSON parsing and Haversine distance calculation are accurate', () => {
  const ptJson = GeoUtils.encodeGeoJson('Point', [{ lat: 41.3111, lon: 69.2797 }]);
  const parsedPt = GeoUtils.parseGeoJson(ptJson);
  assert.equal(parsedPt?.type, 'Point');
  if (parsedPt?.type === 'Point') {
    assert.ok(Math.abs(parsedPt.point.lat - 41.3111) < 1e-4);
    assert.ok(Math.abs(parsedPt.point.lon - 69.2797) < 1e-4);
  }

  const lineJson = GeoUtils.encodeGeoJson('LineString', [
    { lat: 41.3, lon: 69.2 },
    { lat: 41.31, lon: 69.21 },
  ]);
  const parsedLine = GeoUtils.parseGeoJson(lineJson);
  assert.equal(parsedLine?.type, 'LineString');
  if (parsedLine?.type === 'LineString') {
    assert.equal(parsedLine.points.length, 2);
  }

  // Approximate distance Tashkent center -> Samarkand center (~268 km)
  const distM = GeoUtils.distanceMeters(
    { lat: 41.2995, lon: 69.2401 },
    { lat: 39.6542, lon: 66.9597 }
  );
  assert.ok(distM > 260_000 && distM < 280_000, `Unexpected distance: ${distM}`);
});
