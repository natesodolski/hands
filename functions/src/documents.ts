import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { onObjectFinalized } from 'firebase-functions/v2/storage';
import { PDFDocument } from 'pdf-lib';
import { randomUUID } from 'node:crypto';

const BUCKET = 'demo-hands.appspot.com';
const MAX_BYTES = 10 * 1024 * 1024;
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const CATEGORIES = new Set(['IEP', 'evaluation', 'therapy', 'medical', 'other']);
const STALE_MS = 60 * 60 * 1000;

function localOnly() {
  const host = process.env.FIREBASE_STORAGE_EMULATOR_HOST;
  if (process.env.FUNCTIONS_EMULATOR !== 'true' ||
      !['127.0.0.1:9199', 'localhost:9199'].includes(host || '') ||
      (process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT) !== 'demo-hands') {
    throw new HttpsError('failed-precondition', 'Local document storage is unavailable.');
  }
}

function identity(uid: string | undefined, data: unknown) {
  localOnly();
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in to manage documents.');
  const value = data as Record<string, unknown> | null;
  const childId = value?.childId;
  if (typeof childId !== 'string' || !ID.test(childId)) throw new HttpsError('invalid-argument', 'Invalid child.');
  return { uid, childId, data: value || {} };
}

function documentId(data: Record<string, unknown>) {
  if (typeof data.documentId !== 'string' || !ID.test(data.documentId)) throw new HttpsError('invalid-argument', 'Invalid document.');
  return data.documentId;
}

function refs(uid: string, childId: string, id?: string) {
  const db = getFirestore();
  const child = db.doc(`users/${uid}/children/${childId}`);
  const quota = db.doc(`documentQuotas/${uid}/children/${childId}`);
  const record = id ? child.collection('documents').doc(id) : child.collection('documents').doc();
  return { child, quota, record };
}

function path(uid: string, childId: string, id: string) {
  return `users/${uid}/children/${childId}/documents/${id}/original.pdf`;
}

function file(uid: string, childId: string, id: string) {
  return getStorage().bucket(BUCKET).file(path(uid, childId, id));
}

async function currentGeneration(uid: string, childId: string, id: string): Promise<string | number | undefined> {
  try { return (await file(uid, childId, id).getMetadata())[0].generation; }
  catch (error) {
    if ((error as { code?: number }).code === 404) return undefined;
    throw error;
  }
}

async function deleteGeneration(uid: string, childId: string, id: string, generation: string | number | undefined) {
  if (!generation) return;
  try { await file(uid, childId, id).delete({ ifGenerationMatch: Number(generation), ignoreNotFound: true }); }
  catch (error) {
    if ((error as { code?: number }).code !== 412 && (error as { code?: number }).code !== 404) throw error;
  }
}

async function cleanupFailedObject(uid: string, childId: string, id: string, attemptId: string) {
  if (!attemptId) return;
  try {
    const [metadata] = await file(uid, childId, id).getMetadata();
    if (metadata.metadata?.attemptId === attemptId) await deleteGeneration(uid, childId, id, metadata.generation);
  } catch (error) {
    if ((error as { code?: number }).code !== 404) throw error;
  }
}

async function owns(uid: string, childId: string) {
  if (!(await refs(uid, childId).child.get()).exists) throw new HttpsError('permission-denied', 'Child profile unavailable.');
}

async function fail(uid: string, childId: string, id: string, code: string, message: string, generation?: string | number) {
  const { record, quota } = refs(uid, childId, id);
  const targetGeneration = generation ?? await currentGeneration(uid, childId, id);
  const changed = await getFirestore().runTransaction(async tx => {
    const [snap, count] = await Promise.all([tx.get(record), tx.get(quota)]);
    if (!snap.exists || !['uploading', 'validating'].includes(snap.get('status'))) return false;
    tx.update(record, { status: 'failed', slotHeld: false, errorCode: code, errorMessage: message, updatedAt: FieldValue.serverTimestamp() });
    tx.set(quota, { count: Math.max(0, (count.get('count') || 0) - 1) }, { merge: true });
    return true;
  });
  if (changed) await deleteGeneration(uid, childId, id, targetGeneration);
}

async function stale(uid: string, childId: string) {
  const documents = refs(uid, childId).child.collection('documents');
  const list = await documents.where('status', 'in', ['uploading', 'validating']).get();
  for (const snap of list.docs) {
    const updated = snap.get('updatedAt') as Timestamp | undefined;
    if (updated && Date.now() - updated.toMillis() > STALE_MS) {
      await fail(uid, childId, snap.id, 'interrupted', 'Upload interrupted. Reselect the PDF to retry.');
    }
  }
  const failed = await documents.where('status', '==', 'failed').get();
  for (const snap of failed.docs) await cleanupFailedObject(uid, childId, snap.id, snap.get('attemptId'));
}

export const reconcileDocuments = onCall({ region: 'us-central1' }, async request => {
  const { uid, childId } = identity(request.auth?.uid, request.data);
  await owns(uid, childId);
  await stale(uid, childId);
  return { ok: true };
});

export const reserveDocument = onCall({ region: 'us-central1' }, async request => {
  const { uid, childId, data } = identity(request.auth?.uid, request.data);
  const originalFilename = data.originalFilename;
  const sizeBytes = data.sizeBytes;
  const category = data.category;
  if (typeof originalFilename !== 'string' || !originalFilename.trim() || originalFilename.length > 200 ||
      typeof sizeBytes !== 'number' || !Number.isInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > MAX_BYTES ||
      typeof category !== 'string' || !CATEGORIES.has(category) || data.consentVersion !== 1) {
    throw new HttpsError('invalid-argument', 'Select a PDF up to 10 MiB and acknowledge the upload notice.');
  }
  await owns(uid, childId);
  await stale(uid, childId);
  const retryId = data.documentId === undefined ? undefined : documentId(data);
  const { child, quota, record } = refs(uid, childId, retryId);
  if (retryId) {
    const prior = await record.get();
    if (prior.exists && prior.get('status') === 'failed') await cleanupFailedObject(uid, childId, retryId, prior.get('attemptId'));
  }
  const attemptId = randomUUID();
  await getFirestore().runTransaction(async tx => {
    const [childSnap, countSnap, existing] = await Promise.all([
      tx.get(child), tx.get(quota), retryId ? tx.get(record) : Promise.resolve(null),
    ]);
    if (!childSnap.exists) throw new HttpsError('permission-denied', 'Child profile unavailable.');
    if ((countSnap.get('count') || 0) >= 10) throw new HttpsError('resource-exhausted', 'This child already has 10 documents.');
    if (retryId && (!existing?.exists || existing.get('status') !== 'failed')) {
      throw new HttpsError('failed-precondition', 'This upload cannot be retried.');
    }
    const fields = {
      originalFilename: originalFilename.trim(), displayName: originalFilename.trim().replace(/\.pdf$/i, '').slice(0, 120),
      category, sizeBytes, contentType: 'application/pdf', storagePath: path(uid, childId, record.id),
      status: 'uploading', slotHeld: true, attemptId, consentVersion: 1, updatedAt: FieldValue.serverTimestamp(),
    };
    if (retryId) tx.update(record, { ...fields, errorCode: FieldValue.delete(), errorMessage: FieldValue.delete() });
    else tx.create(record, { ...fields, createdAt: FieldValue.serverTimestamp() });
    tx.set(quota, { count: (countSnap.get('count') || 0) + 1 }, { merge: true });
  });
  return { documentId: record.id, attemptId };
});

async function finalize(uid: string, childId: string, id: string, eventAttempt?: string, eventGeneration?: string | number) {
  const { record } = refs(uid, childId, id);
  const start = await getFirestore().runTransaction(async tx => {
    const snap = await tx.get(record);
    if (!snap.exists || snap.get('status') === 'deleting' || snap.get('status') === 'failed') return { kind: 'cleanup' as const };
    if (snap.get('status') === 'uploaded') return { kind: 'done' as const };
    if (eventAttempt !== undefined && eventAttempt !== snap.get('attemptId')) return { kind: 'cleanup' as const };
    if (snap.get('status') === 'uploading') tx.update(record, { status: 'validating', updatedAt: FieldValue.serverTimestamp() });
    return { kind: 'validate' as const, attemptId: snap.get('attemptId') as string };
  });
  if (start.kind === 'cleanup') {
    await deleteGeneration(uid, childId, id, eventGeneration);
    return;
  }
  if (start.kind === 'done') return;
  try {
    const object = file(uid, childId, id);
    const [metadata] = await object.getMetadata();
    if (metadata.metadata?.attemptId !== start.attemptId) {
      await fail(uid, childId, id, 'interrupted', 'Upload interrupted. Reselect the PDF to retry.', metadata.generation);
      return;
    }
    const size = Number(metadata.size);
    if (!Number.isInteger(size) || size < 1 || size > MAX_BYTES || metadata.contentType !== 'application/pdf') {
      await fail(uid, childId, id, 'invalid-file', 'Choose a PDF up to 10 MiB.', metadata.generation); return;
    }
    const [bytes] = await object.download();
    if (bytes.length !== size || bytes.subarray(0, 5).toString('ascii') !== '%PDF-') {
      await fail(uid, childId, id, 'invalid-file', 'The file is not a valid PDF.', metadata.generation); return;
    }
    try {
      const pdf = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: false });
      if (pdf.getPageCount() < 1) throw new Error('empty');
    } catch {
      await fail(uid, childId, id, 'invalid-pdf', 'The PDF is corrupted or encrypted. Choose another file.', metadata.generation); return;
    }
    await getFirestore().runTransaction(async tx => {
      const snap = await tx.get(record);
      if (snap.exists && snap.get('status') === 'validating') {
        tx.update(record, { status: 'uploaded', sizeBytes: size, contentType: metadata.contentType, updatedAt: FieldValue.serverTimestamp() });
      }
    });
  } catch (error) {
    if ((error as { code?: number }).code === 404) return; // The client can still be uploading.
    await fail(uid, childId, id, 'validation-error', 'PDF validation could not finish. Reselect the file to retry.');
  }
}

export const finalizeDocument = onCall({ region: 'us-central1', timeoutSeconds: 60 }, async request => {
  const { uid, childId, data } = identity(request.auth?.uid, request.data);
  await owns(uid, childId);
  await finalize(uid, childId, documentId(data));
  return { ok: true };
});

export const onDocumentStored = onObjectFinalized({ bucket: BUCKET, region: 'us-central1', memory: '512MiB' }, async event => {
  localOnly();
  const match = /^users\/([A-Za-z0-9_-]{1,128})\/children\/([A-Za-z0-9_-]{1,128})\/documents\/([A-Za-z0-9_-]{1,128})\/original\.pdf$/.exec(event.data.name || '');
  if (match) await finalize(match[1], match[2], match[3], event.data.metadata?.attemptId, event.data.generation);
});

export const cancelDocument = onCall({ region: 'us-central1' }, async request => {
  const { uid, childId, data } = identity(request.auth?.uid, request.data);
  await owns(uid, childId);
  await fail(uid, childId, documentId(data), 'cancelled', 'Upload cancelled. Reselect the PDF to retry.');
  return { ok: true };
});

export const deleteDocument = onCall({ region: 'us-central1' }, async request => {
  const { uid, childId, data } = identity(request.auth?.uid, request.data);
  await owns(uid, childId);
  const id = documentId(data);
  const { record, quota } = refs(uid, childId, id);
  await getFirestore().runTransaction(async tx => {
    const snap = await tx.get(record);
    if (snap.exists && snap.get('status') !== 'deleting') tx.update(record, { status: 'deleting', updatedAt: FieldValue.serverTimestamp() });
  });
  try { await file(uid, childId, id).delete({ ignoreNotFound: true }); }
  catch {
    await record.update({ errorCode: 'delete-failed', errorMessage: 'Deletion could not finish. Retry.', updatedAt: FieldValue.serverTimestamp() });
    throw new HttpsError('unavailable', 'Deletion could not finish. Retry.');
  }
  await getFirestore().runTransaction(async tx => {
    const [snap, count] = await Promise.all([tx.get(record), tx.get(quota)]);
    if (!snap.exists || snap.get('status') !== 'deleting') return;
    tx.delete(record);
    if (snap.get('slotHeld') === true) tx.set(quota, { count: Math.max(0, (count.get('count') || 0) - 1) }, { merge: true });
  });
  return { ok: true };
});
