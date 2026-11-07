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
  return { service: instance.exports, records, writes, auth };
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
