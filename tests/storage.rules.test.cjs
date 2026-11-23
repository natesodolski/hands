const { test, before, after } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const { doc, setDoc } = require('firebase/firestore');
const { ref, uploadBytes, getBytes, deleteObject } = require('firebase/storage');

let env;
let userA;
let userB;
const objectPath = 'users/user-a/children/child-1/documents/doc-1/original.pdf';
const pdf = new Uint8Array(Buffer.from('%PDF-1.4\nfictional'));

before(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-hands',
    firestore: { rules: fs.readFileSync(path.resolve(__dirname, '../firestore.rules'), 'utf8') },
    storage: { rules: fs.readFileSync(path.resolve(__dirname, '../storage.rules'), 'utf8') },
  });
  await env.clearFirestore();
  await env.clearStorage();
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    await setDoc(doc(db, 'users/user-a/children/child-1'), { displayName: 'Child' });
    await setDoc(doc(db, 'users/user-a/children/child-1/documents/doc-1'), { status: 'uploading', storagePath: objectPath, attemptId: 'attempt-1' });
  });
  userA = env.authenticatedContext('user-a').storage('gs://demo-hands.appspot.com');
  userB = env.authenticatedContext('user-b').storage('gs://demo-hands.appspot.com');
});
after(async () => { if (env) await env.cleanup(); });

test('owner can upload a reserved PDF only once; other accounts cannot access it', async () => {
  await assertFails(uploadBytes(ref(userB, objectPath), pdf, { contentType: 'application/pdf' }));
  await assertFails(uploadBytes(ref(userA, objectPath.replace('original.pdf', 'other.pdf')), pdf, { contentType: 'application/pdf' }));
  await assertFails(uploadBytes(ref(userA, objectPath), pdf, { contentType: 'text/plain' }));
  await assertFails(uploadBytes(ref(userA, objectPath), new Uint8Array(10 * 1024 * 1024 + 1), { contentType: 'application/pdf' }));
  await assertFails(uploadBytes(ref(userA, objectPath), pdf, { contentType: 'application/pdf', customMetadata: { attemptId: 'wrong' } }));
  await assertSucceeds(uploadBytes(ref(userA, objectPath), pdf, { contentType: 'application/pdf', customMetadata: { attemptId: 'attempt-1' } }));
  await assertFails(uploadBytes(ref(userA, objectPath), pdf, { contentType: 'application/pdf', customMetadata: { attemptId: 'attempt-1' } }));
  await assertFails(getBytes(ref(userB, objectPath)));
  await assertFails(deleteObject(ref(userA, objectPath)));
});

test('only a validated record permits owner reads, including ready and Needs OCR', async () => {
  await assertFails(getBytes(ref(userA, objectPath)));
  for (const status of ['uploaded', 'ready', 'needs-ocr']) {
    await env.withSecurityRulesDisabled(async context => {
      await setDoc(doc(context.firestore(), 'users/user-a/children/child-1/documents/doc-1'), { status, storagePath: objectPath });
    });
    await assertSucceeds(getBytes(ref(userA, objectPath)));
  }
  await env.withSecurityRulesDisabled(async context => {
    await setDoc(doc(context.firestore(), 'users/user-a/children/child-1/documents/doc-1'),
      { status: 'deleting', storagePath: objectPath });
  });
  await assertFails(getBytes(ref(userA, objectPath)));
});
