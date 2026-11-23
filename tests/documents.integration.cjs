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
const { spawnSync } = require('node:child_process');
const requireFunctions = createRequire(path.resolve(__dirname, '../functions/package.json'));
const { initializeApp: initializeAdmin, deleteApp: deleteAdmin } = requireFunctions('firebase-admin/app');
const { getFirestore: getAdminFirestore } = requireFunctions('firebase-admin/firestore');
const { getStorage: getAdminStorage } = requireFunctions('firebase-admin/storage');
const { Timestamp } = requireFunctions('firebase-admin/firestore');
const { requestDocumentDeletion, runDocumentCleanup, retentionEligible, RETENTION } = require('../functions/lib/documentCleanup');

const projectId = 'demo-hands';
const ports = require('../firebase.test.json').emulators;
let a;
let b;
let pdf;
let admin;

async function waitProcessed(db, uid, childId, id) {
  const record = doc(db, `users/${uid}/children/${childId}/documents/${id}`);
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const snapshot = await getDoc(record);
    if (!snapshot.exists() || ['ready', 'needs-ocr', 'failed', 'deleting'].includes(snapshot.get('status'))) return snapshot;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.fail('Background PDF processing did not finish');
}

async function account(label) {
  const app = initializeApp({ apiKey: 'test-key', authDomain: `${projectId}.firebaseapp.com`, projectId,
    storageBucket: `${projectId}.appspot.com`, appId: `test-${label}` }, `documents-${label}`);
  const auth = getAuth(app);
  const db = getFirestore(app);
  const functions = getFunctions(app, 'us-central1');
  const storage = getStorage(app);
  connectAuthEmulator(auth, `http://127.0.0.1:${ports.auth.port}`, { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', ports.firestore.port);
  connectFunctionsEmulator(functions, '127.0.0.1', ports.functions.port);
  connectStorageEmulator(storage, '127.0.0.1', ports.storage.port);
  const email = `${label}-${Date.now()}@example.test`;
  const user = (await createUserWithEmailAndPassword(auth, email, 'test-password-123')).user;
  await setDoc(doc(db, `users/${user.uid}/children/child-1`), { displayName: 'Fictional child', questionnaire: {}, schemaVersion: 1 });
  return { app, auth, db, functions, storage, uid: user.uid,
    attempts: new Map(),
    call: async (name, data) => {
      const result = (await httpsCallable(functions, name)(data)).data;
      if (name === 'finalizeDocument') await waitProcessed(db, user.uid, data.childId, data.documentId);
      return result;
    },
    record: id => doc(db, `users/${user.uid}/children/child-1/documents/${id}`),
    object: id => ref(storage, `users/${user.uid}/children/child-1/documents/${id}/original.pdf`),
  };
}

async function reserve(client, extra = {}) {
  const result = await client.call('reserveDocument', { childId: 'child-1', originalFilename: 'fictional.pdf', sizeBytes: pdf.length,
    category: 'other', consentVersion: 3, processingMode: 'local-only', ...extra });
  client.attempts.set(result.documentId, result.attemptId);
  return result;
}
function upload(client, id, bytes) {
  return uploadBytes(client.object(id), bytes, { contentType: 'application/pdf', customMetadata: { attemptId: client.attempts.get(id) } });
}

before(async () => {
  assert.equal(process.env.AI_MODE, 'mock', 'Run with AI_MODE=mock');
  assert.equal(process.env.GCLOUD_PROJECT, projectId);
  assert.ok(process.env.HANDS_AI_AUDIT_FILE, 'Run through npm run test:documents (provider guard required)');
  pdf = new Uint8Array(fs.readFileSync(path.join(__dirname, 'fixtures/alex-classroom-plan.pdf')));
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
  assert.equal(snapshot.get('status'), 'ready');
  assert.equal(snapshot.get('sizeBytes'), pdf.length);
  assert.equal(snapshot.get('consentReceipt.version'), 3);
  assert.equal(snapshot.get('consentReceipt.processingMode'), 'local-only');
  assert.ok(snapshot.get('consentReceipt.acknowledgedAt'));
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

test('real three-page PDF -> background extraction -> authorized retrieval -> backend citation; no provider calls', async () => {
  const db = getAdminFirestore(admin);
  const childPath = `users/${a.uid}/children/child-1`;
  await setDoc(doc(a.db, `users/${a.uid}`), { activeChildId: 'child-1' });
  await setDoc(doc(a.db, `users/${a.uid}/children/sibling`), { displayName: 'Fictional sibling' });
  const { documentId } = await reserve(a, { originalFilename: 'alex-classroom-plan.pdf' });
  await upload(a, documentId, pdf);
  // No finalize callable or pre-seeded text: the Storage event must do the work.
  const ready = await waitProcessed(a.db, a.uid, 'child-1', documentId);
  assert.equal(ready.get('status'), 'ready');
  assert.equal(ready.get('pageCount'), 3);
  const chunks = await db.doc(`${childPath}/documents/${documentId}`).collection('chunks').get();
  const target = 'For classroom tests, Alex may use the quiet testing room';
  assert.deepEqual(chunks.docs.filter(chunk => chunk.get('text').includes(target)).map(chunk => chunk.get('page')), [3]);
  assert.ok(chunks.docs.some(chunk => chunk.get('page') === 1));
  assert.ok(chunks.docs.some(chunk => chunk.get('page') === 2));
  // This editable name must be resolved by the backend, never supplied in a chat request.
  await updateDoc(a.record(documentId), { displayName: 'Alex classroom plan', updatedAt: serverTimestamp() });
  const question = 'Which room can Alex use for classroom tests?';
  const ask = async (client, childId, id, text = question, documents = true) => {
    await setDoc(doc(client.db, `users/${client.uid}/children/${childId}/conversations/default/messages/${id}`), {
      id, childId, sender: 'user', kind: 'chat', text, createdAt: Date.now(), timestamp: serverTimestamp(),
      ...(documents ? { searchDocuments: true } : {}),
    });
    return (await client.call('askHandsAssistant', { childId, messageId: id })).reply;
  };
  const noEvidence = reply => {
    assert.equal(reply, 'I couldn’t find supporting evidence in this child’s documents');
    assert.doesNotMatch(reply, /quiet testing room|Source:|PDF page|Retrieved passage/);
  };
  const reply = await ask(a, 'child-1', 'room-question');
  assert.match(reply, /^Retrieved passage \(mock; not generated advice\):/);
  assert.ok(reply.includes(target));
  assert.match(reply, /Source: Alex classroom plan \(PDF page 3\)\.$/);
  assert.equal((await getDoc(doc(a.db, `${childPath}/conversations/default/messages/reply_room-question`))).get('text'), reply);
  noEvidence(await ask(a, 'child-1', 'unanswered', 'What is Alex’s favorite lunch?'));
  noEvidence(await ask(a, 'child-1', 'common-only', 'What does the document say?'));
  await updateDoc(doc(a.db, `users/${a.uid}`), { activeChildId: 'sibling' });
  noEvidence(await ask(a, 'sibling', 'sibling-question'));
  await assert.rejects(a.call('askHandsAssistant', { childId: 'child-1', messageId: 'room-question' }), { code: 'functions/not-found' });
  await updateDoc(doc(a.db, `users/${a.uid}`), { activeChildId: 'child-1' });
  await setDoc(doc(b.db, `users/${b.uid}`), { activeChildId: 'child-1' });
  noEvidence(await ask(b, 'child-1', 'other-account-question'));
  assert.match(await ask(b, 'child-1', 'ordinary-chat', 'Hello', false), /^Development mock reply:/);
  const identity = { uid: a.uid, childId: 'child-1', documentId };
  assert.equal(await requestDocumentDeletion(db, identity, 'owner'), 'pending');
  noEvidence(await ask(a, 'child-1', 'deleting-question'));
  await a.call('deleteDocument', { childId: 'child-1', documentId });
  assert.equal((await db.doc(`${childPath}/documents/${documentId}`).collection('chunks').get()).empty, true);
  noEvidence(await ask(a, 'child-1', 'deleted-question'));
  // Retrying the original message ID must not replay a stale cached citation.
  noEvidence((await a.call('askHandsAssistant', { childId: 'child-1', messageId: 'room-question' })).reply);
  const events = fs.readFileSync(process.env.HANDS_AI_AUDIT_FILE, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
  assert.ok(events.some(event => event.event === 'sdk-guard-installed'));
  assert.equal(events.filter(event => event.event === 'provider-call').length, 0);
});

test('an image-only PDF is Needs OCR with no searchable chunks', async () => {
  const document = await PDFDocument.create();
  const page = document.addPage([200, 200]);
  const pixel = await document.embedPng(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aFuoAAAAASUVORK5CYII=', 'base64'));
  page.drawImage(pixel, { x: 10, y: 10, width: 180, height: 180 });
  const bytes = await document.save();
  const { documentId } = await reserve(a, { sizeBytes: bytes.length });
  await upload(a, documentId, bytes);
  const snapshot = await waitProcessed(a.db, a.uid, 'child-1', documentId);
  assert.equal(snapshot.get('status'), 'needs-ocr');
  assert.equal(snapshot.get('chunkCount'), 0);
  await a.call('deleteDocument', { childId: 'child-1', documentId });
});

test('document questions without a checkbox still retrieve, and processing documents cannot supply evidence', async () => {
  await setDoc(doc(b.db, `users/${b.uid}`), { activeChildId: 'child-1' });
  const { documentId } = await reserve(b);
  await upload(b, documentId, pdf);
  assert.equal((await waitProcessed(b.db, b.uid, 'child-1', documentId)).get('status'), 'ready');
  const record = getAdminFirestore(admin).doc(b.record(documentId).path);
  await record.update({ status: 'processing' });
  const ask = async id => {
    await setDoc(doc(b.db, `users/${b.uid}/children/child-1/conversations/default/messages/${id}`), {
      id, childId: 'child-1', sender: 'user', kind: 'chat',
      text: 'According to the documents, which room can Alex use for classroom tests?',
      createdAt: Date.now(), timestamp: serverTimestamp(),
    });
    return (await b.call('askHandsAssistant', { childId: 'child-1', messageId: id })).reply;
  };
  assert.equal(await ask('processing-evidence'), 'I couldn’t find supporting evidence in this child’s documents');
  await record.update({ status: 'ready' });
  assert.match(await ask('ready-evidence'), /quiet testing room.*Source: fictional \(PDF page 3\)/s);
  await b.call('deleteDocument', { childId: 'child-1', documentId });
});

test('invalid bytes fail safely and retry with a reselected PDF succeeds', async () => {
  const { documentId } = await reserve(a);
  await upload(a, documentId, new Uint8Array(Buffer.from('not a PDF')));
  await a.call('finalizeDocument', { childId: 'child-1', documentId });
  assert.equal((await getDoc(a.record(documentId))).get('status'), 'failed');
  await reserve(a, { documentId });
  await upload(a, documentId, pdf);
  await a.call('finalizeDocument', { childId: 'child-1', documentId });
  assert.equal((await getDoc(a.record(documentId))).get('status'), 'ready');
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
  assert.equal((await getDoc(a.record(documentId))).get('status'), 'ready');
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
  assert.equal((await getDoc(a.record(documentId))).get('status'), 'ready');
  await a.call('deleteDocument', { childId: 'child-1', documentId });
});

test('signed-out calls and spoofed identities are rejected before document access', async () => {
  const guest = initializeApp({ apiKey: 'test-key', projectId, appId: 'test-guest' }, 'documents-guest');
  const functions = getFunctions(guest, 'us-central1');
  connectFunctionsEmulator(functions, '127.0.0.1', ports.functions.port);
  try {
    await assert.rejects(httpsCallable(functions, 'reserveDocument')({ childId: 'child-1',
      originalFilename: 'fictional.pdf', sizeBytes: pdf.length, category: 'other', consentVersion: 3, processingMode: 'local-only' }),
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
  await setDoc(doc(a.db, `users/${a.uid}/children/child-2`), { displayName: 'Other fictional child' });
  assert.equal((await a.call('deleteDocument', { childId: 'child-2', documentId })).status, 'completed');
  assert.equal((await getDoc(a.record(documentId))).get('status'), 'uploading');
  await assert.rejects(b.call('cancelDocument', { childId: 'child-1', documentId }),
    error => error.code === 'functions/not-found');
  await assert.rejects(a.call('finalizeDocument', { childId: 'child-1', documentId,
    storagePath: `users/${b.uid}/children/child-1/documents/${documentId}/original.pdf` }),
  error => error.code === 'functions/invalid-argument');
  await b.call('deleteDocument', { childId: 'child-1', documentId });
  assert.equal((await getDoc(a.record(documentId))).get('status'), 'uploading');
  await a.call('deleteDocument', { childId: 'child-1', documentId });
});

test('consent policy is local-only and stale or forged consent is rejected', async () => {
  const policy = await a.call('documentUploadPolicy', { childId: 'child-1' });
  assert.deepEqual(policy, { consentVersion: 3, processingMode: 'local-only', storage: 'Firebase development emulators' });
  for (const extra of [{ consentVersion: 1 }, { processingMode: 'external-ai' }, { consentVersion: undefined }]) {
    await assert.rejects(reserve(a, extra), error => error.code === 'functions/invalid-argument');
  }
  await assert.rejects(a.call('documentUploadPolicy', { childId: 'child-1', uid: b.uid }),
    error => error.code === 'functions/invalid-argument');
});

test('deletion removes nested records and retains only a private tombstone', async () => {
  const { documentId } = await reserve(a);
  await upload(a, documentId, pdf);
  await a.call('finalizeDocument', { childId: 'child-1', documentId });
  const db = getAdminFirestore(admin);
  const record = db.doc(a.record(documentId).path);
  const page = record.collection('pages').doc('page-1');
  const chunk = page.collection('chunks').doc('chunk-1');
  await page.set({ text: 'synthetic page' });
  await chunk.set({ text: 'synthetic chunk' });
  assert.equal((await a.call('deleteDocument', { childId: 'child-1', documentId })).status, 'completed');
  assert.equal((await page.get()).exists, false);
  assert.equal((await chunk.get()).exists, false);
  assert.equal((await record.get()).exists, false);
  const job = record.parent.parent.collection('documentDeletionJobs').doc(documentId);
  assert.equal((await job.get()).get('status'), 'completed');
  assert.equal((await job.get()).get('steps'), undefined);
  await assert.rejects(getDoc(doc(a.db, job.path)));
});

test('partial provider cleanup retries without deleting shared resources', async () => {
  const { documentId } = await reserve(a);
  const db = getAdminFirestore(admin);
  const identity = { uid: a.uid, childId: 'child-1', documentId };
  const bucket = getAdminStorage(admin).bucket('demo-hands.appspot.com');
  const shared = { untouched: true };
  let calls = 0;
  const adapter = { id: 'fake-provider', removeDocumentResources: async given => {
    assert.deepEqual(given, identity);
    assert.equal(shared.untouched, true);
    if (++calls === 1) throw new Error('provider temporarily unavailable');
  } };
  assert.equal(await requestDocumentDeletion(db, identity, 'owner'), 'pending');
  assert.equal((await runDocumentCleanup(db, bucket, identity, [adapter], true)).status, 'pending');
  assert.equal((await db.doc(a.record(documentId).path).get()).get('status'), 'deleting');
  assert.equal((await runDocumentCleanup(db, bucket, identity, [adapter], true)).status, 'completed');
  assert.equal(shared.untouched, true);
  assert.equal(calls, 2);
  assert.equal((await runDocumentCleanup(db, bucket, identity, [adapter], true)).status, 'completed');
});

test('retention selects abandoned and failed records but preserves active and valid files', async () => {
  const now = Date.now();
  const old = Timestamp.fromMillis(now - RETENTION.failedMs - 1000);
  const recent = Timestamp.fromMillis(now - 1000);
  assert.equal(retentionEligible({ status: 'uploading', updatedAt: old }, now), true);
  assert.equal(retentionEligible({ status: 'failed', updatedAt: old }, now), true);
  assert.equal(retentionEligible({ status: 'uploading', updatedAt: recent }, now), false);
  assert.equal(retentionEligible({ status: 'uploaded', updatedAt: old }, now), false);
  assert.equal(retentionEligible({ status: 'deleting', updatedAt: old }, now), false);
  assert.equal(retentionEligible({ status: 'validating', updatedAt: old }, now), false);
  assert.equal(retentionEligible({ status: 'validating', updatedAt: old, workerLeaseUntil: recent }, now), true);
  const { documentId } = await reserve(a);
  const record = getAdminFirestore(admin).doc(a.record(documentId).path);
  await record.update({ updatedAt: old });
  const identity = { uid: a.uid, childId: 'child-1', documentId };
  assert.equal(await requestDocumentDeletion(getAdminFirestore(admin), identity, 'retention', now), 'pending');
  await runDocumentCleanup(getAdminFirestore(admin), getAdminStorage(admin).bucket('demo-hands.appspot.com'), identity, [], true);
  assert.equal((await record.get()).exists, false);
});

test('an authenticated upload heartbeat renews activity only for its current attempt', async () => {
  const { documentId, attemptId } = await reserve(a);
  const record = getAdminFirestore(admin).doc(a.record(documentId).path);
  const old = Timestamp.fromMillis(Date.now() - RETENTION.abandonedUploadMs - 1000);
  await record.update({ updatedAt: old });
  await assert.rejects(a.call('heartbeatDocumentUpload', { childId: 'child-1', documentId,
    attemptId: '00000000-0000-0000-0000-000000000000' }), error => error.code === 'functions/not-found');
  assert.equal((await record.get()).get('updatedAt').toMillis(), old.toMillis());
  await a.call('heartbeatDocumentUpload', { childId: 'child-1', documentId, attemptId });
  assert.equal(retentionEligible((await record.get()).data(), Date.now()), false);
  await a.call('deleteDocument', { childId: 'child-1', documentId });
});

test('local cleanup dry-run leaves eligible data and execute removes it', async () => {
  const db = getAdminFirestore(admin);
  const record = db.doc(`users/${a.uid}/children/child-1/documents/expired-cli-test`);
  await record.set({ storagePath: `users/${a.uid}/children/child-1/documents/expired-cli-test/original.pdf`,
    status: 'failed', slotHeld: false, updatedAt: Timestamp.fromMillis(Date.now() - RETENTION.failedMs - 1000) });
  const invoke = args => {
    const result = spawnSync(process.execPath, ['functions/scripts/cleanup.cjs', ...args], {
      cwd: path.resolve(__dirname, '..'), encoding: 'utf8', env: process.env, timeout: 30000,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stdout + result.stderr, /fictional\.pdf|synthetic page|diagnosis/i);
    return JSON.parse(result.stdout.trim());
  };
  assert.ok(invoke([]).eligible >= 1);
  assert.equal((await record.get()).exists, true);
  assert.ok(invoke(['--execute']).completed >= 1);
  assert.equal((await record.get()).exists, false);
});
