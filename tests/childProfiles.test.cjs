const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

function harness(initial = {}) {
  const records = new Map(Object.entries(initial));
  const auth = { currentUser: { uid: 'parent-a' } };
  let generated = 0;
  const writes = [];
  const ref = value => ({ path: value, id: value.split('/').at(-1) });
  const snapshot = reference => {
    const data = records.get(reference.path);
    return { id: reference.id, exists: () => data !== undefined, data: () => data };
  };
  const firestore = {
    collection: (base, ...segments) => ref([base.path, ...segments].filter(Boolean).join('/')),
    doc: (base, ...segments) => ref(segments.length ? [base.path, ...segments].filter(Boolean).join('/') :
      typeof base === 'object' && base.path ? `${base.path}/new-${++generated}` : ''),
    getDoc: async reference => snapshot(reference),
    getDocFromServer: async reference => snapshot(reference),
    getDocs: async reference => ({ docs: [...records.keys()]
      .filter(key => key.startsWith(`${reference.path}/`) && !key.slice(reference.path.length + 1).includes('/'))
      .map(key => snapshot(ref(key))) }),
    serverTimestamp: () => 'SERVER_TIME',
    runTransaction: async (_db, callback) => {
      const staged = [];
      const transaction = {
        get: async reference => snapshot(reference),
        set: (reference, data, options) => staged.push({ operation: 'set', reference, data, options }),
        update: (reference, data) => staged.push({ operation: 'update', reference, data }),
      };
      const result = await callback(transaction);
      for (const item of staged) {
        const previous = records.get(item.reference.path) || {};
        records.set(item.reference.path, item.operation === 'update' || item.options?.merge ?
          { ...previous, ...item.data } : item.data);
        writes.push(item);
      }
      return result;
    },
  };
  const file = path.resolve(process.cwd(), 'firebase/childProfiles.ts');
  const compiled = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mocks = {
    'firebase/auth': { getAuth: () => auth },
    'firebase/firestore': firestore,
    './firebaseConfig': { db: { path: '' }, firebaseApp: {} },
  };
  const instance = new Module(file, module);
  instance.filename = file;
  instance.paths = Module._nodeModulePaths(path.dirname(file));
  const previous = Module._load;
  Module._load = function(request, parent, isMain) {
    if (Object.hasOwn(mocks, request)) return mocks[request];
    return previous.call(this, request, parent, isMain);
  };
  try { instance._compile(compiled, file); }
  finally { Module._load = previous; }
  return { service: instance.exports, records, writes, auth, firestore };
}

test('new questionnaire creates one child, stores activeChildId and timestamps, then edits that child', async () => {
  const { service, records } = harness();
  const childId = await service.createChildProfile({ childAge: '8' });
  const parent = records.get('users/parent-a');
  const childPath = `users/parent-a/children/${childId}`;
  assert.equal(parent.activeChildId, childId);
  assert.equal(parent.childProfileSchemaVersion, 1);
  assert.deepEqual(records.get(childPath), {
    displayName: 'Child profile', questionnaire: { childAge: '8' }, schemaVersion: 1,
    createdAt: 'SERVER_TIME', updatedAt: 'SERVER_TIME',
  });
  assert.equal((await service.loadActiveChild()).child.id, childId);
  await service.updateChildQuestionnaire(childId, { childAge: '9' });
  assert.equal(records.get(childPath).questionnaire.childAge, '9');
  assert.equal(records.size, 2);
  await assert.rejects(service.createChildProfile({ childAge: '10' }));
});

test('legacy migration preserves all fields, is idempotent, and leaves legacy data', async () => {
  const legacy = { childAge: '7', customArray: ['a', 'b'], nested: { detail: 'keep' }, timestamp: 'OLD' };
  const { service, records, writes } = harness({ 'users/parent-a': { questionnaire: legacy } });
  assert.equal(await service.migrateLegacyQuestionnaire(), 'primary');
  const child = records.get('users/parent-a/children/primary');
  assert.deepEqual(child.questionnaire, legacy);
  assert.deepEqual(records.get('users/parent-a').questionnaire, legacy);
  assert.equal(records.get('users/parent-a').activeChildId, 'primary');
  const before = writes.length;
  assert.equal(await service.migrateLegacyQuestionnaire(), 'primary');
  assert.equal(writes.length, before);
  await service.updateChildQuestionnaire('primary', { childAge: '8' });
  assert.equal(records.get('users/parent-a/children/primary').questionnaire.customArray[0], 'a');
  assert.equal(records.get('users/parent-a/children/primary').questionnaire.childAge, '8');
});

test('migration never overwrites a newer primary child', async () => {
  const path = 'users/parent-a/children/primary';
  const newer = { questionnaire: { childAge: '10', custom: 'newer' }, updatedAt: 'NEW' };
  const { service, records } = harness({ 'users/parent-a': { questionnaire: { childAge: '5' } }, [path]: newer });
  assert.equal(await service.migrateLegacyQuestionnaire(), 'primary');
  assert.deepEqual(records.get(path), newer);
  assert.equal(records.get('users/parent-a').activeChildId, 'primary');
});

test('migration repairs a dangling active child pointer without replacing a newer primary child', async () => {
  const path = 'users/parent-a/children/primary';
  const newer = { questionnaire: { childAge: '11' }, updatedAt: 'NEW' };
  const { service, records } = harness({
    'users/parent-a': { activeChildId: 'missing-child', questionnaire: { childAge: '5' } },
    [path]: newer,
  });
  const active = await service.loadActiveChild();
  assert.equal(active.child.id, 'primary');
  assert.equal(records.get('users/parent-a').activeChildId, 'primary');
  assert.deepEqual(records.get(path), newer);
});

test('child and document references reject path traversal and require authentication', () => {
  const { service, auth } = harness();
  assert.equal(service.documentRef('primary', 'document-1').path,
    'users/parent-a/children/primary/documents/document-1');
  assert.throws(() => service.childRef('../parent-b'));
  assert.throws(() => service.documentRef('primary', 'bad/id'));
  auth.currentUser = null;
  assert.throws(() => service.childrenRef());
});

test('changing the active child selects only an existing child beneath the signed-in user', async () => {
  const { service, records } = harness({
    'users/parent-a': { activeChildId: 'first' },
    'users/parent-a/children/first': { questionnaire: { childAge: '7' }, schemaVersion: 1 },
    'users/parent-a/children/second': { questionnaire: { childAge: '9' }, schemaVersion: 1 },
    'users/parent-b/children/second': { questionnaire: { childAge: '3' }, schemaVersion: 1 },
  });
  await service.changeActiveChild('second');
  assert.equal(records.get('users/parent-a').activeChildId, 'second');
  assert.equal((await service.loadActiveChild()).child.questionnaire.childAge, '9');
  await assert.rejects(service.changeActiveChild('missing'));
  assert.equal(records.get('users/parent-a').activeChildId, 'second');
});

test('profile list includes only usable children owned by the signed-in account in a stable order', async () => {
  const { service, auth } = harness({
    'users/parent-a/children/z': { displayName: 'Zoe', questionnaire: {}, schemaVersion: 1 },
    'users/parent-a/children/b': { displayName: 'Alex', questionnaire: {}, schemaVersion: 1 },
    'users/parent-a/children/a': { displayName: 'Alex', questionnaire: {}, schemaVersion: 1 },
    'users/parent-a/children/b/documents/pdf': { displayName: 'Report', questionnaire: {} },
    'users/parent-a/children/broken': { displayName: 'Broken' },
    'users/parent-a/children/future': { questionnaire: {}, schemaVersion: 2 },
    'users/parent-b/children/sibling': { displayName: 'Other account', questionnaire: {} },
  });
  assert.deepEqual((await service.listChildProfiles()).map(child => child.id), ['a', 'b', 'z']);
  auth.currentUser = null;
  await assert.rejects(service.listChildProfiles(), /Authentication required/);
});

test('profile list rejects a result received after the account changes', async () => {
  const { service, auth, firestore } = harness();
  firestore.getDocs = async () => {
    auth.currentUser = { uid: 'parent-b' };
    return { docs: [] };
  };
  await assert.rejects(service.listChildProfiles(), /Account changed/);
});

test('switching rejects invalid, malformed, and other-account children without changing the active profile', async () => {
  const { service, records } = harness({
    'users/parent-a': { activeChildId: 'first' },
    'users/parent-a/children/broken': { displayName: 'Broken' },
    'users/parent-b/children/private': { questionnaire: {}, schemaVersion: 1 },
  });
  for (const childId of ['../parent-b', 'broken', 'private']) await assert.rejects(service.changeActiveChild(childId));
  assert.equal(records.get('users/parent-a').activeChildId, 'first');
});

test('renaming the active profile trims its name and preserves questionnaire, documents, conversation, and selection', async () => {
  const childPath = 'users/parent-a/children/first';
  const original = { displayName: 'Child profile', questionnaire: { childAge: '8', custom: 'keep' }, schemaVersion: 1, createdAt: 'CREATED', updatedAt: 'OLD' };
  const { service, records } = harness({
    'users/parent-a': { activeChildId: 'first' }, [childPath]: original,
    [`${childPath}/documents/report`]: { displayName: 'Saved report' },
    [`${childPath}/conversations/default/messages/message`]: { text: 'Saved conversation' },
  });
  await service.renameChildProfile('first', '  Alex  ');
  assert.deepEqual(records.get(childPath), { ...original, displayName: 'Alex', updatedAt: 'SERVER_TIME' });
  assert.equal(records.get('users/parent-a').activeChildId, 'first');
  assert.deepEqual(records.get(`${childPath}/documents/report`), { displayName: 'Saved report' });
  assert.deepEqual(records.get(`${childPath}/conversations/default/messages/message`), { text: 'Saved conversation' });
});

test('named profiles validate names and renaming refuses missing, inactive, or other-account children', async () => {
  const { service, writes } = harness({
    'users/parent-a': { activeChildId: 'first' },
    'users/parent-a/children/first': { questionnaire: {}, schemaVersion: 1 },
    'users/parent-a/children/second': { questionnaire: {}, schemaVersion: 1 },
    'users/parent-b/children/private': { questionnaire: {}, schemaVersion: 1 },
  });
  for (const invalid of ['', '   ', 'a'.repeat(121), null]) {
    await assert.rejects(service.renameChildProfile('first', invalid));
    await assert.rejects(service.createNamedChildProfile(invalid));
  }
  for (const id of ['missing', 'second', 'private', '../parent-b']) await assert.rejects(service.renameChildProfile(id, 'Alex'));
  assert.equal(writes.length, 0);
  await service.renameChildProfile('first', 'a'.repeat(120));
  assert.equal(writes.length, 1);
});

test('a named sibling is created and selected with no inherited profile data or changes to existing children', async () => {
  const firstPath = 'users/parent-a/children/first';
  const first = { displayName: 'Alex', questionnaire: { childAge: '8' }, schemaVersion: 1, createdAt: 'OLD' };
  const { service, records } = harness({ 'users/parent-a': { activeChildId: 'first', accountSetting: 'keep' }, [firstPath]: first });
  const id = await service.createNamedChildProfile('  Sam  ');
  assert.notEqual(id, 'first');
  assert.deepEqual(records.get(`users/parent-a/children/${id}`), {
    displayName: 'Sam', questionnaire: {}, schemaVersion: 1, createdAt: 'SERVER_TIME', updatedAt: 'SERVER_TIME',
  });
  assert.deepEqual(records.get(firstPath), first);
  assert.equal(records.get('users/parent-a').activeChildId, id);
  assert.equal(records.get('users/parent-a').accountSetting, 'keep');
  assert.equal((await service.loadActiveChild()).child.displayName, 'Sam');
  await service.changeActiveChild('first');
  assert.deepEqual((await service.loadActiveChild()).child.questionnaire, { childAge: '8' });
});

test('named creation supports the first profile and preserves unmigrated legacy answers before creating another', async () => {
  const fresh = harness();
  const firstId = await fresh.service.createNamedChildProfile('Alex');
  assert.equal(fresh.records.get('users/parent-a').activeChildId, firstId);
  assert.equal((await fresh.service.loadActiveChild()).child.displayName, 'Alex');
  const legacy = { childAge: '7', customField: ['keep'] };
  const { service, records } = harness({ 'users/parent-a': { questionnaire: legacy } });
  const newId = await service.createNamedChildProfile('Sam');
  assert.deepEqual(records.get('users/parent-a/children/primary').questionnaire, legacy);
  assert.deepEqual(records.get('users/parent-a').questionnaire, legacy);
  assert.deepEqual(records.get(`users/parent-a/children/${newId}`).questionnaire, {});
  assert.equal(records.get('users/parent-a').activeChildId, newId);
});
