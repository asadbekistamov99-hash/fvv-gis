import test from 'node:test';
import assert from 'node:assert/strict';
import { CitizenReportEntity, InfrastructureObjectEntity, SyncOperationEntity, UserAccountEntity, isNotificationVisibleTo } from '../types/gis';
import {
  Repository,
  StoreSnapshot,
  findObjectWithQueuedEdits,
  loadStore,
  migrateLocalFieldwork,
  migrateLocalRegistry,
  migrateLocalReports,
  nextQueuedEdit,
  nextQueuedReport,
  queuedInspections,
  queuedReports,
  saveStore,
} from './repository';
import { toIncident } from '../core/reports';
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
  regionId = 'UZ-TK',
  attachments: { filename: string; uriString: string }[] = []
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
      attachments,
    },
    accountByPhone(store, '+998900000011')
  );
  assert.ok(result);
  return result;
}

test('saveStore reports a refused write', () => {
  assert.equal(saveStore(seed()), false);
});

const reportParams = {
  category: 'other',
  description: 'something broke',
  regionId: 'UZ-TK',
  location: { lat: 41.3, lon: 69.2 },
  photos: [{ name: 'a.jpg', dataUrl: 'data:image/jpeg;base64,/9j/' }],
};
const serverReport: CitizenReportEntity = {
  id: 'report-1',
  userId: 'acc-citizen-1',
  category: 'other',
  description: 'something broke',
  regionId: 'UZ-TK',
  geometryJson: null,
  contactPhone: null,
  status: 'received',
  resolution: null,
  isSynthetic: true,
  reportedAt: null,
  createdAt: '2026-12-28T10:00:00Z',
  updatedAt: '2026-12-28T10:00:00Z',
};

test('records of a local account follow its phone number to the server account', () => {
  const store = seed();
  const local = accountByPhone(store, '+998900000001');
  const server = { ...local, id: 'server-id' };
  const queued = Repository.queueReport(store, reportParams, local).next;

  const adopted = Repository.adoptLocalRecords(queued, server);
  assert.equal(adopted.syncQueue[0].ownerId, server.id);
  assert.equal(Repository.adoptLocalRecords(adopted, server), adopted);

  const stranger = { ...server, id: 'other', phone: '+998901112233' };
  const other = Repository.adoptLocalRecords(adopted, stranger);
  assert.equal(nextQueuedReport(other.syncQueue, stranger, NONE), null);
  assert.deepEqual(queuedReports(other.syncQueue, stranger), []);
});

test('a sent report keeps its place in the queue until its photos are uploaded', () => {
  const store = { ...seed(), personalOwnerId: 'acc-citizen-1' };
  const author = accountByPhone(store, '+998900000001');
  const { next, operation } = Repository.queueReport(store, reportParams, author);
  assert.deepEqual(queuedReports(next.syncQueue, author).map((r) => r.status), ['queued_offline']);

  const settled = Repository.settleReport(next, operation, serverReport);
  assert.deepEqual(settled.syncQueue.map((op) => [op.action, op.objectId]), [['upload', 'report-1']]);
  assert.deepEqual(settled.attachments.map((a) => a.reportId), ['report-1']);
  assert.deepEqual(settled.reports, [serverReport]);
  assert.deepEqual(queuedReports(settled.syncQueue, author), []);

  const withoutPhotos = Repository.queueReport(store, { ...reportParams, photos: [] }, author);
  const done = Repository.settleReport(withoutPhotos.next, withoutPhotos.operation, serverReport);
  assert.equal(done.syncQueue.length, 0);
  // Signed out while it was being sent: the answer must not stay on the device.
  const signedOut = { ...next, personalOwnerId: null };
  assert.deepEqual(Repository.settleReport(signedOut, operation, serverReport).reports, []);
});

test('a discarded report takes its photos with it', () => {
  const store = seed();
  const { next, operation } = Repository.queueReport(store, reportParams, accountByPhone(store, '+998900000001'));
  const discarded = Repository.discardEdit(next, operation.operationId);
  assert.deepEqual([discarded.syncQueue.length, discarded.attachments.length], [0, 0]);
});

test('a notification read offline stays read, but only for the account that read it', () => {
  const item = { id: 'n', userId: 'a', title: '', body: '', kind: 'x', readAt: null, createdAt: '' };
  const loaded = Repository.replacePersonalData(seed(), 'a', [], [item]);
  const read = Repository.markNotificationRead(loaded, 'n');
  assert.ok(Repository.replacePersonalData(read, 'a', [], [item]).inbox[0].readAt);
  assert.equal(Repository.replacePersonalData(read, 'b', [], [item]).inbox[0].readAt, null);
});

test('reports that never left the browser are queued for the server', () => {
  const store = seed();
  const old = (id: string, userId: string, status: string) => ({ ...serverReport, id, userId, status });
  const { reports, syncQueue } = migrateLocalReports({
    ...store,
    reports: [
      old('rep-1', 'acc-citizen-1', 'received'),
      { ...old('rep-emg-1', 'guest-emergency', 'queued_offline'), category: 'gas_pipeline', geometryJson: '{' },
      old('rep-2', 'acc-citizen-1', 'closed'),
      old('rep-demo-1', 'acc-citizen-1', 'in_progress'),
    ],
  });
  assert.deepEqual(reports, []);
  assert.deepEqual(
    syncQueue?.map((op) => [op.entityType, op.ownerId, JSON.parse(op.payloadJson).category]),
    [
      ['citizen_report', 'acc-citizen-1', 'other'],
      ['emergency_incident', null, 'emergency:gas_pipeline'],
    ]
  );
  assert.equal(JSON.parse(syncQueue?.[0].payloadJson ?? '').reported_at, serverReport.createdAt);
});

test('only an open emergency report with a place is shown on the map', () => {
  const pin = {
    ...serverReport,
    category: 'emergency:gas_pipeline',
    description: 'Gas: near the school',
    geometryJson: serverObject.geometryJson,
  };
  assert.deepEqual(
    [toIncident(pin)?.categoryId, toIncident(pin)?.name],
    ['gas_pipeline', 'Gas']
  );
  assert.equal(toIncident({ ...pin, status: 'resolved' }), null);
  assert.equal(toIncident({ ...pin, category: 'other' }), null);
  assert.equal(toIncident({ ...pin, geometryJson: null }), null);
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

  const marked = Repository.markAllNotificationsRead(
    { ...store, notifications: [personal] },
    citizen
  ).notifications;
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
    infrastructure: [local, { ...serverObject, id: 'demo-obj-1' }],
    syncQueue: [],
  });
  assert.deepEqual(migrated.infrastructure, []);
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

const inspectionOf = (objectId: string) => ({
  objectId,
  objectName: 'T-1',
  condition: 'good',
  operationalStatus: 'working',
  notes: ' fine ',
  nextInspectionDate: null,
});

test('files and inspections of a new object wait until the server has it', () => {
  const author = accountByPhone(seed(), '+998900000011');
  const photo = [{ filename: 'a.jpg', uriString: 'data:' }];
  const created = edit(seed(), 'new', null, [], 'UZ-TK', photo);
  const localId = created.operation.objectId ?? '';
  const { next } = Repository.queueInspection(created.next, inspectionOf(localId), author);
  assert.deepEqual(next.syncQueue.map((op) => op.entityType), ['inspection', 'object_file', 'infrastructure']);
  // A second save replaces the first and is newer than its file, which must still not go first.
  const resaved = edit(next, 'newer', localId).next;
  assert.equal(nextQueuedEdit(resaved.syncQueue, author, NONE)?.entityType, 'infrastructure');
  const refused = Repository.refuseEdit(next, created.operation, 'no', null);
  assert.equal(nextQueuedEdit(refused.syncQueue, author, NONE), null);

  const settled = Repository.settleEdit(next, created.operation, { ...serverObject, id: 'server-9' });
  assert.deepEqual(settled.syncQueue.map((op) => [op.action, op.objectId]), [
    ['create', 'server-9'],
    ['upload', 'server-9'],
  ]);
  assert.deepEqual(settled.attachments.map((att) => att.objectId), ['server-9']);
  const file = nextQueuedEdit(settled.syncQueue, author, NONE);
  assert.equal(file?.entityType, 'object_file');
  const uploaded = Repository.discardEdit(settled, file?.operationId ?? '');
  assert.deepEqual([uploaded.syncQueue.length, uploaded.attachments.length], [1, 0]);

  const discarded = Repository.discardEdit(refused, created.operation.operationId);
  assert.deepEqual([discarded.syncQueue.length, discarded.attachments.length], [0, 0]);
});

test('a refused inspection leaves the object and its other edits alone', () => {
  const author = accountByPhone(seed(), '+998900000011');
  const photo = [{ filename: 'a.jpg', uriString: 'data:' }];
  const edited = edit(seed(), 'edited', serverObject.id, [serverObject], 'UZ-TK', photo).next;
  const { next, operation } = Repository.queueInspection(edited, inspectionOf(serverObject.id), author);
  const refused = Repository.refuseEdit(next, operation, 'no', null);
  assert.deepEqual(queuedInspections(refused.syncQueue, serverObject.id, author).map((i) => [i.notes, i.syncStatus]), [
    ['fine', 'conflict'],
  ]);
  const discarded = Repository.discardEdit(refused, operation.operationId);
  assert.deepEqual([discarded.syncQueue.length, discarded.attachments.length], [2, 1]);
  const citizen = accountByPhone(seed(), '+998900000001');
  assert.deepEqual(queuedInspections(next.syncQueue, serverObject.id, citizen), []);
});

test('old local inspections and files are queued; those of demo objects and drawn routes are dropped', () => {
  const store = seed();
  const objectId = '3f2b8a52-8d0c-4a35-9c55-0d6b1a5f0001';
  const old = {
    objectId,
    condition: 'good',
    operationalStatus: 'working',
    notes: 'old',
    nextInspectionDate: 'soon',
    createdAt: '2026-12-01T00:00:00Z',
  };
  const file = { reportId: null, filename: 'a.jpg', mimeType: '', uriString: '', scanStatus: '', createdAt: '' };
  const migrated = migrateLocalFieldwork({
    ...store,
    inspections: [
      { ...old, id: 'i1', inspectorName: 'Demo xodim A' },
      { ...old, id: 'i2', inspectorName: 'Someone' },
      { ...old, id: 'i3', inspectorName: 'Demo xodim A', objectId: 'demo-obj-1' },
    ] as never,
    attachments: [
      { ...file, id: 'f1', objectId },
      { ...file, id: 'f2', objectId: 'demo-obj-1' },
      { ...file, id: 'f3', objectId: null, reportId: 'r' },
    ],
    routes: [{ id: 'route-1' }] as never,
  });
  const inspections = (migrated.syncQueue ?? []).filter((op) => op.entityType === 'inspection');
  const payloads = inspections.map((op) => JSON.parse(op.payloadJson) as Record<string, unknown>);
  assert.deepEqual(inspections.map((op) => op.ownerId), ['acc-emp-1', null]);
  assert.deepEqual(payloads.map((p) => p.notes), ['old', 'old (Someone)']);
  assert.deepEqual([payloads[0].inspected_at, payloads[0].next_inspection_date], [old.createdAt, null]);
  assert.deepEqual(migrated.attachments?.map((a) => a.id), ['f1', 'f3']);
  assert.deepEqual([migrated.routes, migrated.inspections], [[], []]);
});
