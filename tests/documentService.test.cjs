const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

function loadService(captured) {
  const file = path.resolve(process.cwd(), 'firebase/documentService.ts');
  const compiled = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mocks = {
    'firebase/auth': { getAuth: () => ({ currentUser: { uid: 'test-user' } }) },
    'firebase/firestore': {
      collection: () => ({}), query: () => ({}), orderBy: () => ({}), onSnapshot: () => () => {},
      doc: (_db, value) => ({ path: value }),
      serverTimestamp: () => 'server-time',
      updateDoc: async (ref, fields) => { captured.update = { ref, fields }; },
    },
    'firebase/storage': { ref: () => ({}), uploadBytesResumable: () => ({}) },
    './documentFunctions': { documentCallable: () => async data => {
      captured.reserve = data;
      throw new Error('stop after reservation payload');
    } },
    './firebaseConfig': { db: {}, storage: {}, firebaseApp: { options: {
      projectId: 'demo-hands', storageBucket: 'demo-hands.appspot.com',
    } } },
    './childProfiles': { validChildId: value => /^[A-Za-z0-9_-]{1,128}$/.test(value) },
    './emulators': { useFirebaseEmulators: true },
    './documentConsent': { validUploadPolicy: value => value?.consentVersion === 2 && value?.processingMode === 'local-only' },
  };
  const instance = new Module(file, module);
  instance.filename = file;
  instance.paths = Module._nodeModulePaths(path.dirname(file));
  const previous = Module._load;
  Module._load = function(request, parent, isMain) {
    if (Object.hasOwn(mocks, request)) return mocks[request];
    return previous.call(this, request, parent, isMain);
  };
  try { instance._compile(compiled, file); return instance.exports; }
  finally { Module._load = previous; }
}

test('first upload omits documentId from the callable payload', async () => {
  const captured = {};
  const service = loadService(captured);
  await assert.rejects(service.uploadDocument('child-1', { name: 'fictional.pdf', size: 10, uri: 'file:///test', mimeType: 'application/pdf' },
    'evaluation', undefined, { consentVersion: 2, processingMode: 'local-only' }, true,
    () => {}, () => {}, () => false), /stop after reservation payload/);
  assert.equal(Object.hasOwn(captured.reserve, 'documentId'), false);
  assert.equal(captured.reserve.childId, 'child-1');
  assert.equal(captured.reserve.consentVersion, 2);
  assert.equal(captured.reserve.processingMode, 'local-only');
});

test('unacknowledged or unknown processing mode never reserves an upload', async () => {
  const captured = {};
  const service = loadService(captured);
  const asset = { name: 'fictional.pdf', size: 10, uri: 'file:///test', mimeType: 'application/pdf' };
  await assert.rejects(service.uploadDocument('child-1', asset, 'other', undefined,
    { consentVersion: 2, processingMode: 'local-only' }, false, () => {}, () => {}, () => false));
  await assert.rejects(service.uploadDocument('child-1', asset, 'other', undefined,
    { consentVersion: 2, processingMode: 'external-ai' }, true, () => {}, () => {}, () => false));
  assert.equal(captured.reserve, undefined);
});

test('renaming targets the document record, including its ID', async () => {
  const captured = {};
  const service = loadService(captured);
  await service.editDocument('child-1', 'doc-1', { displayName: 'Renamed' });
  assert.equal(captured.update.ref.path, 'users/test-user/children/child-1/documents/doc-1');
  assert.equal(captured.update.fields.displayName, 'Renamed');
});
