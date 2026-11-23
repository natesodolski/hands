const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const { collection, deleteDoc, doc, getDoc, getDocs, setDoc, updateDoc } = require('firebase/firestore');

let environment;
let userA;
let signedOut;

before(async () => {
  environment = await initializeTestEnvironment({
    projectId: 'demo-hands',
    firestore: { rules: fs.readFileSync(path.resolve(__dirname, '../firestore.rules'), 'utf8') },
  });
  await environment.clearFirestore();
  await environment.withSecurityRulesDisabled(async context => {
    const database = context.firestore();
    await setDoc(doc(database, 'users', 'user-b'), { activeChildId: 'primary' });
    await setDoc(doc(database, 'users', 'user-b', 'children', 'primary'), { questionnaire: { childAge: '8' } });
    await setDoc(doc(database, 'users', 'user-b', 'children', 'primary', 'documents', 'report-1'), { fileName: 'fictional.pdf' });
  });
  userA = environment.authenticatedContext('user-a').firestore();
  signedOut = environment.unauthenticatedContext().firestore();
});

after(async () => { if (environment) await environment.cleanup(); });

test('user A can create and access only their own child and document metadata', async () => {
  const parent = doc(userA, 'users', 'user-a');
  const child = doc(userA, 'users', 'user-a', 'children', 'primary');
  const document = doc(userA, 'users', 'user-a', 'children', 'primary', 'documents', 'report-1');
  await assertSucceeds(setDoc(parent, { activeChildId: 'primary' }));
  await assertSucceeds(setDoc(child, { questionnaire: { childAge: '7' } }));
  await assertFails(setDoc(document, { status: 'uploaded' }));
  assert.equal((await assertSucceeds(getDoc(child))).exists(), true);
  assert.equal((await assertSucceeds(getDoc(document))).exists(), false);
  await assertSucceeds(getDocs(collection(userA, 'users', 'user-a', 'children')));
  await assertSucceeds(getDocs(collection(userA, 'users', 'user-a', 'children', 'primary', 'documents')));
});

test('client may edit only document name and category', async () => {
  const document = doc(userA, 'users', 'user-a', 'children', 'primary', 'documents', 'server-made');
  await environment.withSecurityRulesDisabled(async context => {
    await setDoc(doc(context.firestore(), 'users', 'user-a', 'children', 'primary', 'documents', 'server-made'), {
      displayName: 'Fictional', originalFilename: 'fictional.pdf', category: 'other', status: 'uploaded',
      storagePath: 'users/user-a/children/primary/documents/server-made/original.pdf',
      updatedAt: new Date(),
    });
  });
  const { serverTimestamp } = require('firebase/firestore');
  await assertSucceeds(updateDoc(document, { displayName: 'New name', category: 'IEP', updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(document, { status: 'uploaded', sizeBytes: 123, updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(document, { storagePath: 'other', updatedAt: serverTimestamp() }));
  await assertFails(deleteDoc(document));
  const job = doc(userA, 'users', 'user-a', 'children', 'primary', 'documentDeletionJobs', 'server-made');
  const chunk = doc(userA, 'users', 'user-a', 'children', 'primary', 'documents', 'server-made', 'pages', 'one');
  await assertFails(setDoc(job, { status: 'completed' }));
  await assertFails(getDoc(job));
  await assertFails(setDoc(chunk, { text: 'fictional' }));
  await assertFails(getDoc(chunk));
});

test('user A cannot read, list, create, update, or delete user B child or documents', async () => {
  const parent = doc(userA, 'users', 'user-b');
  const child = doc(userA, 'users', 'user-b', 'children', 'primary');
  const document = doc(userA, 'users', 'user-b', 'children', 'primary', 'documents', 'report-1');
  await assertFails(getDoc(parent));
  await assertFails(getDoc(child));
  await assertFails(getDocs(collection(userA, 'users', 'user-b', 'children')));
  await assertFails(setDoc(doc(userA, 'users', 'user-b', 'children', 'other'), { questionnaire: {} }));
  await assertFails(updateDoc(child, { displayName: 'changed' }));
  await assertFails(deleteDoc(child));
  await assertFails(getDoc(document));
  await assertFails(getDocs(collection(userA, 'users', 'user-b', 'children', 'primary', 'documents')));
  await assertFails(setDoc(doc(userA, 'users', 'user-b', 'children', 'primary', 'documents', 'other'), { status: 'pending' }));
  await assertFails(updateDoc(document, { status: 'failed' }));
  await assertFails(deleteDoc(document));
});

test('signed-out requests cannot access parents, children, documents, or chat', async () => {
  await assertFails(getDoc(doc(signedOut, 'users', 'user-b')));
  await assertFails(getDoc(doc(signedOut, 'users', 'user-b', 'children', 'primary')));
  await assertFails(getDoc(doc(signedOut, 'users', 'user-b', 'children', 'primary', 'documents', 'report-1')));
  await assertFails(getDocs(collection(signedOut, 'users', 'user-b', 'children')));
  await assertFails(setDoc(doc(signedOut, 'users', 'user-b', 'children', 'primary', 'conversations', 'default', 'messages', 'message-1'),
    { childId: 'primary', text: 'fictional' }));
});

test('chat messages must be tagged for the active child', async () => {
  const messages = collection(userA, 'users', 'user-a', 'children', 'primary', 'conversations', 'default', 'messages');
  const { serverTimestamp } = require('firebase/firestore');
  const payload = (id, extra = {}) => ({ id, childId: 'primary', sender: 'user', kind: 'chat',
    text: 'fictional', createdAt: Date.now(), timestamp: serverTimestamp(), ...extra });
  await assertSucceeds(setDoc(doc(messages, 'valid'), payload('valid')));
  await assertSucceeds(setDoc(doc(messages, 'document-question'), payload('document-question', { searchDocuments: true })));
  await assertFails(setDoc(doc(messages, 'forged-search'), payload('forged-search', { searchDocuments: 'true' })));
  await assertFails(setDoc(doc(messages, 'forged-citation'), payload('forged-citation', { documentReply: true })));
  await assertFails(setDoc(doc(messages, 'wrong-child'), payload('wrong-child', { childId: 'other' })));
  await assertFails(setDoc(doc(messages, 'missing-child'), payload('missing-child', { childId: '' })));
  await assertFails(setDoc(doc(messages, 'forged-bot'), payload('forged-bot', { sender: 'bot' })));
  await assertFails(setDoc(doc(messages, 'forged-role'), payload('forged-role', { role: 'system' })));
  await assertFails(setDoc(doc(messages, 'long'), payload('long', { text: 'x'.repeat(4001) })));
  await assertFails(updateDoc(doc(messages, 'valid'), { sender: 'bot' }));
  await assertFails(deleteDoc(doc(messages, 'valid')));
  await assertFails(setDoc(doc(userA, 'users/user-a/children/primary/conversations/default/assistantRequests/valid'), { status: 'completed' }));
});
