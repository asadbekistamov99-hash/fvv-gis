import test from 'node:test';
import assert from 'node:assert/strict';
import { InfrastructureObjectEntity, SyncOperationEntity, UserAccountEntity, isNotificationVisibleTo } from '../types/gis';
import {
  Repository,
  StoreSnapshot,
  findObjectWithQueuedEdits,
  loadStore,
  migrateLocalRegistry,
  nextQueuedEdit,
  saveStore,
} from './repository';
import { applyPassportFields } from '../core/passportFields';

// localStorage is absent in Node, so this yields the untouched demo seed.
const seed = (): StoreSnapshot => loadStore();

function accountByPhone(store: StoreSnapshot, phone: string): UserAccountEntity {
  const account = store.accounts.find((a) => a.phone === phone);
  assert.ok(account);
  return account;
}

const serverObject: InfrastructureObjectEntity = {
  id: 'server-1',
  code: 'S-1',
  name: 'server name',
  description: '',
  categoryId: 'fire_hydrant',
  regionId: 'UZ-TK',
  districtId: 'D-1',
  geometryJson: '{"type":"Point","coordinates":[69.2,41.3]}',
  operationalStatus: 'working',
  lifecycle: 'published',
  sensitivity: 'internal',
  version: 4,
  passportJson: '{}',
  accuracyM: null,
  updatedAt: '',
  isSynthetic: true,
};

const NONE: ReadonlySet<string> = new Set();

function edit(
  store: StoreSnapshot,
  name: string,
  id: string | null = null,
  objects: InfrastructureObjectEntity[] = [serverObject],
  regionId = 'UZ-TK'
): { next: StoreSnapshot; operation: SyncOperationEntity } {
  const result = Repository.queueObjectEdit(
    store,
    objects,
    {
      existingId: id,
      baseVersion: null,
      code: 'T-1',
      name,
      description: '',
      categoryId: 'fire_hydrant',
      regionId,
      geometryJson: serverObject.geometryJson,
      operationalStatus: 'working',
      passportJson: '{}',
      accuracyM: null,
      attachments: [{ filename: 'a.jpg', uriString: 'data:' }],
    },
    accountByPhone(store, '+998900000011')
  );
  assert.ok(result);
  return result;
}

test('saveStore reports a refused write', () => {
  assert.equal(saveStore(seed()), false);
});

test('records of a local account follow its phone number to the server account', () => {
  const store = seed();
  const local = accountByPhone(store, '+998900000001');
  const server = { ...local, id: 'server-id' };
  const queued = Repository.submitCitizenReport(store, {
    userId: local.id,
    category: 'other',
    description: 'x',
    regionId: 'UZ-TK',
    location: null,
    contactPhone: null,
    attachmentCount: 0,
    isOffline: true,
  }).next;

  const adopted = Repository.adoptLocalRecords(queued, server);
  const owned = (s: StoreSnapshot, id: string) => s.reports.filter((r) => r.userId === id).length;
  assert.equal(owned(adopted, local.id), 0);
  assert.equal(owned(adopted, server.id), owned(queued, local.id));
  assert.equal(JSON.parse(adopted.syncQueue[0].payloadJson).user_id, server.id);
  assert.equal(Repository.adoptLocalRecords(adopted, server), adopted);

  const stranger = { ...server, id: 'other', phone: '+998901112233' };
  assert.deepEqual(Repository.adoptLocalRecords(adopted, stranger).reports, adopted.reports);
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

test('an object created offline can be reopened and corrected before it is sent once', () => {
  const first = edit(seed(), 'first');
  const id = first.operation.objectId;
  assert.ok(id);
  assert.equal(findObjectWithQueuedEdits([], first.next.syncQueue, id)?.name, 'first');

  const second = edit(first.next, 'second', id);
  assert.equal(second.next.syncQueue.length, 1);
  assert.equal(second.operation.action, 'create');

  const saved = { ...serverObject, id: 'server-2', version: 1 };
  const settled = Repository.settleEdit(second.next, second.operation, saved);
  assert.equal(settled.syncQueue.length, 0);
  assert.equal(settled.syncedIds[id], 'server-2');
  assert.ok(settled.attachments.every((att) => att.objectId === 'server-2'));
  // A form still open under the local id edits the object the server created.
  assert.equal(edit(settled, 'third', id, [saved]).operation.objectId, 'server-2');
});

test('a save follows an edit whose answer was lost instead of replacing it', () => {
  const first = edit(seed(), 'first');
  const id = first.operation.objectId;
  const attempted = Repository.markEditAttempted(first.next, first.operation.operationId);
  const second = edit(attempted, 'second', id);
  const account = accountByPhone(second.next, '+998900000011');
  assert.equal(second.next.syncQueue.length, 2);
  assert.equal(
    nextQueuedEdit(second.next.syncQueue, account, NONE)?.operationId,
    first.operation.operationId
  );
  assert.equal(
    nextQueuedEdit(second.next.syncQueue, account, new Set([first.operation.operationId])),
    null
  );

  const settled = Repository.settleEdit(second.next, first.operation, { ...serverObject, version: 1 });
  const [rest] = settled.syncQueue;
  assert.deepEqual([rest.action, rest.objectId, rest.expectedVersion], ['update', 'server-1', 1]);

  const refused = Repository.refuseEdit(second.next, first.operation, 'x', null);
  assert.deepEqual(refused.syncQueue.map((op) => [op.action, op.status]), [['create', 'pending']]);
});

test('repeated offline edits keep the version the user started from', () => {
  const first = edit(seed(), 'a', serverObject.id);
  const newer = [{ ...serverObject, version: 9 }];
  const second = edit(first.next, 'b', serverObject.id, newer);
  assert.equal(second.next.syncQueue.length, 1);
  assert.equal(second.operation.expectedVersion, 4);
});

test('a version conflict shows the server copy until the user keeps or discards the edit', () => {
  const { next, operation } = edit(seed(), 'mine', serverObject.id);
  const refused = Repository.refuseEdit(next, operation, '409', 6);
  assert.equal(
    findObjectWithQueuedEdits([serverObject], refused.syncQueue, serverObject.id)?.name,
    'server name'
  );
  const [retried] = Repository.retryEdit(refused, [serverObject], operation.operationId).syncQueue;
  assert.deepEqual([retried.status, retried.expectedVersion], ['pending', 6]);
  assert.notEqual(retried.operationId, operation.operationId);
  assert.equal(Repository.discardEdit(refused, operation.operationId).syncQueue.length, 0);
});

test('an edit is sent only by its author', () => {
  const { next } = edit(seed(), 'mine');
  const colleague = accountByPhone(next, '+998900000012');
  assert.equal(nextQueuedEdit(next.syncQueue, colleague, NONE), null);
});

test('a district is dropped when the object moves to another region', () => {
  const district = (regionId: string) =>
    JSON.parse(edit(seed(), 'x', serverObject.id, [serverObject], regionId).operation.payloadJson)
      .district_id;
  assert.equal(district('UZ-TK'), 'D-1');
  assert.equal(district('UZ-SA'), null);
});

test('objects of the old local registry become queued creations', () => {
  const local = { ...serverObject, id: 'obj-1', passportJson: '{"schema_version":1,"owner_org":"X"}' };
  const migrated = migrateLocalRegistry({
    infrastructure: [local, { ...serverObject, id: 'demo-obj-1' }, { ...serverObject, id: 'emg-1' }],
    syncQueue: [],
  });
  assert.deepEqual(migrated.infrastructure, []);
  assert.deepEqual(migrated.incidents?.map((o) => o.id), ['emg-1']);
  assert.deepEqual(migrated.syncQueue?.map((op) => [op.action, op.objectId]), [['create', 'obj-1']]);
  assert.deepEqual(JSON.parse(migrated.syncQueue?.[0].payloadJson ?? '').passport, {
    notes: 'owner_org: X',
  });
});

test('passport values the form did not change are sent back exactly', () => {
  const passport = {
    measurement_date: '2026-10-15T08:30:00Z',
    flow_lps: 12.5,
    material: 'steel',
    extensions: {},
    hydrant_type: 'k',
  };
  const texts = { measurement_date: '2026-10-15', flow_lps: '13', material: '' };
  assert.deepEqual(applyPassportFields(passport, 'fire_hydrant', texts), {
    ...passport,
    flow_lps: 13,
    material: null,
  });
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
