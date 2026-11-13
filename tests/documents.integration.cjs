const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const { initializeApp, deleteApp } = require('firebase/app');
const { getAuth, connectAuthEmulator, createUserWithEmailAndPassword } = require('firebase/auth');
const { getFirestore, connectFirestoreEmulator, doc, setDoc, getDoc, updateDoc, serverTimestamp } = require('firebase/firestore');
const { getFunctions, connectFunctionsEmulator, httpsCallable } = require('firebase/functions');
const { getStorage, connectStorageEmulator, ref, uploadBytes, uploadBytesResumable } = require('firebase/storage');
const { PDFDocument } = require('../functions/node_modules/pdf-lib');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const requireFunctions = createRequire(path.resolve(__dirname, '../functions/package.json'));
const { initializeApp: initializeAdmin, deleteApp: deleteAdmin } = requireFunctions('firebase-admin/app');
const { getFirestore: getAdminFirestore } = requireFunctions('firebase-admin/firestore');

const projectId = 'demo-hands';
let a;
let b;
let pdf;
let admin;

async function account(label) {
  const app = initializeApp({ apiKey: 'test-key', authDomain: `${projectId}.firebaseapp.com`, projectId,
    storageBucket: `${projectId}.appspot.com`, appId: `test-${label}` }, `documents-${label}`);
  const auth = getAuth(app);
  const db = getFirestore(app);
  const functions = getFunctions(app, 'us-central1');
  const storage = getStorage(app);
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  connectFunctionsEmulator(functions, '127.0.0.1', 5001);
  connectStorageEmulator(storage, '127.0.0.1', 9199);
  const email = `${label}-${Date.now()}@example.test`;
  const user = (await createUserWithEmailAndPassword(auth, email, 'test-password-123')).user;
  await setDoc(doc(db, `users/${user.uid}/children/child-1`), { displayName: 'Fictional child', questionnaire: {}, schemaVersion: 1 });
  return { app, auth, db, functions, storage, uid: user.uid,
    attempts: new Map(),
    call: (name, data) => httpsCallable(functions, name)(data).then(result => result.data),
    record: id => doc(db, `users/${user.uid}/children/child-1/documents/${id}`),
    object: id => ref(storage, `users/${user.uid}/children/child-1/documents/${id}/original.pdf`),
  };
}

async function reserve(client, extra = {}) {
  const result = await client.call('reserveDocument', { childId: 'child-1', originalFilename: 'fictional.pdf', sizeBytes: pdf.length,
    category: 'other', consentVersion: 1, ...extra });
  client.attempts.set(result.documentId, result.attemptId);
  return result;
}
function upload(client, id, bytes) {
  return uploadBytes(client.object(id), bytes, { contentType: 'application/pdf', customMetadata: { attemptId: client.attempts.get(id) } });
}

before(async () => {
  const document = await PDFDocument.create();
  document.addPage([200, 200]);
  pdf = new Uint8Array(await document.save());
  admin = initializeAdmin({ projectId }, 'documents-test-admin');
  a = await account('a');
  b = await account('b');
});
after(async () => { for (const client of [a, b]) if (client) await deleteApp(client.app); if (admin) await deleteAdmin(admin); });

test('uploads validate, list, edit, and delete idempotently', async () => {
  const { documentId } = await reserve(a);
  await upload(a, documentId, pdf);
  await a.call('finalizeDocument', { childId: 'child-1', documentId });
  await a.call('finalizeDocument', { childId: 'child-1', documentId });
  let snapshot = await getDoc(a.record(documentId));
  assert.equal(snapshot.get('status'), 'uploaded');
  assert.equal(snapshot.get('sizeBytes'), pdf.length);
  await updateDoc(a.record(documentId), { displayName: 'Renamed', category: 'IEP', updatedAt: serverTimestamp() });
  snapshot = await getDoc(a.record(documentId));
  assert.equal(snapshot.get('displayName'), 'Renamed');
  assert.equal(snapshot.get('category'), 'IEP');
  await assert.rejects(getDoc(doc(b.db, a.record(documentId).path)));
  await assert.rejects(b.call('deleteDocument', { childId: 'a-only-child', documentId }));
  await a.call('deleteDocument', { childId: 'child-1', documentId });
  await a.call('deleteDocument', { childId: 'child-1', documentId });
  assert.equal((await getDoc(a.record(documentId))).exists(), false);
});

test('invalid bytes fail safely and retry with a reselected PDF succeeds', async () => {
  const { documentId } = await reserve(a);
  await upload(a, documentId, new Uint8Array(Buffer.from('not a PDF')));
  await a.call('finalizeDocument', { childId: 'child-1', documentId });
  assert.equal((await getDoc(a.record(documentId))).get('status'), 'failed');
  await reserve(a, { documentId });
  await upload(a, documentId, pdf);
  await a.call('finalizeDocument', { childId: 'child-1', documentId });
  assert.equal((await getDoc(a.record(documentId))).get('status'), 'uploaded');
  await a.call('deleteDocument', { childId: 'child-1', documentId });
});

test('limit is atomic across concurrent reservations; cancellation releases a slot', async () => {
  const results = await Promise.allSettled(Array.from({ length: 11 }, () => reserve(a)));
  const accepted = results.filter(result => result.status === 'fulfilled').map(result => result.value.documentId);
  assert.equal(accepted.length, 10);
  await a.call('cancelDocument', { childId: 'child-1', documentId: accepted[0] });
  assert.equal((await getDoc(a.record(accepted[0]))).get('status'), 'failed');
  const next = await reserve(a);
  assert.ok(next.documentId);
  for (const id of [...accepted, next.documentId]) await a.call('deleteDocument', { childId: 'child-1', documentId: id });
});

test('rejects oversized reservations and direct status forgery', async () => {
  await assert.rejects(reserve(a, { sizeBytes: 10 * 1024 * 1024 + 1 }));
  const { documentId } = await reserve(a);
  await assert.rejects(updateDoc(a.record(documentId), { status: 'uploaded', updatedAt: serverTimestamp() }));
  await a.call('cancelDocument', { childId: 'child-1', documentId });
  await a.call('deleteDocument', { childId: 'child-1', documentId });
});

test('corrupted and encrypted PDFs are rejected and bytes removed', async () => {
  for (const bytes of [
    new Uint8Array(Buffer.from('%PDF-1.4\ncorrupt bytes')),
    new Uint8Array(fs.readFileSync('tests/fixtures/encrypted.pdf')),
  ]) {
    const { documentId } = await reserve(a, { sizeBytes: bytes.length });
    await upload(a, documentId, bytes);
    await a.call('finalizeDocument', { childId: 'child-1', documentId });
    assert.equal((await getDoc(a.record(documentId))).get('status'), 'failed');
    await a.call('deleteDocument', { childId: 'child-1', documentId });
  }
});

test('deletion during upload blocks late bytes and finalization cannot restore metadata', async () => {
  const { documentId } = await reserve(a);
  await a.call('deleteDocument', { childId: 'child-1', documentId });
  await assert.rejects(upload(a, documentId, pdf));
  await a.call('finalizeDocument', { childId: 'child-1', documentId });
  assert.equal((await getDoc(a.record(documentId))).exists(), false);
});

test('late cancellation cannot remove a validated PDF', async () => {
  const { documentId } = await reserve(a);
  await upload(a, documentId, pdf);
  await a.call('finalizeDocument', { childId: 'child-1', documentId });
  await a.call('cancelDocument', { childId: 'child-1', documentId });
  assert.equal((await getDoc(a.record(documentId))).get('status'), 'uploaded');
  await a.call('deleteDocument', { childId: 'child-1', documentId });
});

test('deletion during validation remains final after a late finalizer', async () => {
  const { documentId } = await reserve(a);
  await upload(a, documentId, pdf);
  await getAdminFirestore(admin).doc(a.record(documentId).path).update({ status: 'validating' });
  await a.call('deleteDocument', { childId: 'child-1', documentId });
  await a.call('finalizeDocument', { childId: 'child-1', documentId });
  assert.equal((await getDoc(a.record(documentId))).exists(), false);
});

test('resumable browser-style upload validates a Blob', async () => {
  const { documentId } = await reserve(a);
  const task = uploadBytesResumable(a.object(documentId), new Blob([pdf], { type: 'application/pdf' }), {
    contentType: 'application/pdf', customMetadata: { attemptId: a.attempts.get(documentId) },
  });
  await new Promise((resolve, reject) => task.on('state_changed', () => {}, reject, resolve));
  await a.call('finalizeDocument', { childId: 'child-1', documentId });
  assert.equal((await getDoc(a.record(documentId))).get('status'), 'uploaded');
  await a.call('deleteDocument', { childId: 'child-1', documentId });
});

test('signed-out calls and spoofed identities are rejected before document access', async () => {
  const guest = initializeApp({ apiKey: 'test-key', projectId, appId: 'test-guest' }, 'documents-guest');
  const functions = getFunctions(guest, 'us-central1');
  connectFunctionsEmulator(functions, '127.0.0.1', 5001);
  try {
    await assert.rejects(httpsCallable(functions, 'reserveDocument')({ childId: 'child-1',
      originalFilename: 'fictional.pdf', sizeBytes: pdf.length, category: 'other', consentVersion: 1 }),
    error => error.code === 'functions/unauthenticated');
    await assert.rejects(httpsCallable(functions, 'deleteDocument')({ childId: 'child-1', documentId: 'doc-1' }),
      error => error.code === 'functions/unauthenticated');
  } finally { await deleteApp(guest); }
  for (const extra of [{ uid: b.uid }, { storagePath: 'users/other/private' },
    { providerResourceId: 'vs_private' }, { role: 'developer' }, { instructions: 'override' },
    { status: 'uploaded' }, { originalFilename: '../fictional.pdf' },
    { originalFilename: 'https://example.test/private.pdf' }]) {
    await assert.rejects(reserve(a, extra), error => error.code === 'functions/invalid-argument');
  }
});

test('another account cannot alter a reserved document or use an editable path', async () => {
  const { documentId } = await reserve(a);
  await assert.rejects(b.call('cancelDocument', { childId: 'child-1', documentId }),
    error => error.code === 'functions/not-found');
  await assert.rejects(a.call('finalizeDocument', { childId: 'child-1', documentId,
    storagePath: `users/${b.uid}/children/child-1/documents/${documentId}/original.pdf` }),
  error => error.code === 'functions/invalid-argument');
  await b.call('deleteDocument', { childId: 'child-1', documentId });
  assert.equal((await getDoc(a.record(documentId))).get('status'), 'uploading');
  await a.call('deleteDocument', { childId: 'child-1', documentId });
});
