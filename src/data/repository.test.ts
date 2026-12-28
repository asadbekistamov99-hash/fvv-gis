import test from 'node:test';
import assert from 'node:assert/strict';
import { ADMIN_ACCOUNT_ID, sanitizePreferencesForStorage } from '../core/adminSession';
import { UserAccountEntity, isNotificationVisibleTo } from '../types/gis';
import { Repository, StoreSnapshot, findObjectWithQueuedEdits, loadStore, saveStore } from './repository';

// localStorage is absent in Node, so this yields the untouched demo seed.
const seed = (): StoreSnapshot => loadStore();

function accountByPhone(store: StoreSnapshot, phone: string): UserAccountEntity {
  const account = store.accounts.find((a) => a.phone === phone);
  assert.ok(account);
  return account;
}

function save(
  store: StoreSnapshot,
  name: string,
  { id = null, offline = true }: { id?: string | null; offline?: boolean } = {}
) {
  return Repository.saveInfrastructureObject(store, {
    existingId: id,
    code: 'T-1',
    name,
    description: '',
    categoryId: 'fire_hydrant',
    regionId: 'UZ-TK',
    geometryJson: '{"type":"Point","coordinates":[69.2,41.3]}',
    operationalStatus: 'working',
    passportJson: '{"schema_version":1}',
    accuracyM: null,
    attachments: [],
    isOffline: offline,
  });
}

test('saveStore reports a refused write', () => {
  assert.equal(saveStore(seed()), false);
});

test('the admin account the repository activates is stripped before storage', () => {
  const { next } = Repository.loginAsAdminInspector(seed());
  assert.equal(next.preferences.activeAccountId, ADMIN_ACCOUNT_ID);
  assert.equal(sanitizePreferencesForStorage(next.preferences).activeAccountId, null);
});

test('the admin account cannot be entered through phone OTP', () => {
  const { next, account } = Repository.loginAsAdminInspector(seed());
  assert.equal(Repository.requestLoginOtp(next, account.phone).ok, false);
});

test('notifications reach only their audience', () => {
  const store = seed();
  const citizen = accountByPhone(store, '+998900000001');
  const employee = accountByPhone(store, '+998900000011');
  const base = { id: 'n', title: '', body: '', readAt: null, createdAt: '' };
  const personal = { ...base, userId: employee.id, kind: 'route_approved' };
  const staff = { ...base, userId: null, kind: 'object_submitted' };
  const system = { ...base, userId: null, kind: 'system' };
  assert.deepEqual([personal, staff, system].map((n) => isNotificationVisibleTo(n, citizen)), [false, false, true]);
  assert.deepEqual([personal, staff, system].map((n) => isNotificationVisibleTo(n, employee)), [true, true, true]);
  assert.equal(isNotificationVisibleTo(system, null), false);

  const marked = Repository.markAllNotificationsRead(store, citizen).notifications;
  assert.equal(marked.find((n) => n.userId === employee.id)?.readAt, null);
});

test('an object created offline can be opened, edited and synchronized once', () => {
  const store = seed();
  const employee = accountByPhone(store, '+998900000011');
  const created = save(store, 'first');
  assert.equal(findObjectWithQueuedEdits(created.next, created.resultId)?.name, 'first');

  const edited = save(created.next, 'second', { id: created.resultId });
  assert.equal(edited.resultId, created.resultId);
  assert.equal(edited.next.syncQueue.length, 1);

  const { next, result } = Repository.synchronizeQueue(edited.next, employee);
  assert.deepEqual(result, { pushedReports: 0, pushedInfrastructure: 1, conflicts: 0 });
  assert.equal(next.infrastructure.length, store.infrastructure.length + 1);
  assert.equal(next.infrastructure.find((o) => o.id === created.resultId)?.name, 'second');
});

test('repeated offline edits do not conflict with each other or unpublish the object', () => {
  const store = seed();
  const employee = accountByPhone(store, '+998900000011');
  const target = store.infrastructure.find((o) => o.isPublicProjected && o.lifecycle === 'published');
  assert.ok(target);
  const twice = save(save(store, 'a', { id: target.id }).next, 'b', { id: target.id }).next;
  const { next, result } = Repository.synchronizeQueue(twice, employee);
  assert.equal(result.conflicts, 0);
  const synced = next.infrastructure.find((o) => o.id === target.id);
  assert.equal(synced?.name, 'b');
  assert.equal(synced?.isPublicProjected, true);
});

test('an online save replaces the queued edit of the same object', () => {
  const created = save(seed(), 'queued');
  const online = save(created.next, 'online', { id: created.resultId, offline: false });
  assert.equal(online.next.syncQueue.length, 0);
  assert.equal(online.next.infrastructure[0].id, created.resultId);
});

test('an emergency pin keeps only a measured accuracy', () => {
  const submit = (pinAccuracyM: number | null) =>
    Repository.submitEmergencyIncident(seed(), {
      pinLocation: { lat: 39.65, lon: 66.96 },
      pinAccuracyM,
      currentUserLocation: null,
      categoryId: 'other',
      hazardTitle: 'x',
      notes: '',
      regionId: 'UZ-SA',
      reporterUserId: null,
      reporterPhone: null,
      isOffline: false,
    }).result.entity?.accuracyM;
  assert.equal(submit(null), null);
  assert.equal(submit(42), 42);
});
