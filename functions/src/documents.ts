import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { onObjectFinalized } from 'firebase-functions/v2/storage';
import { PDFDocument } from 'pdf-lib';
import { randomUUID } from 'node:crypto';
import { authenticatedUid, documentPath, exactData, requireChild, requireDocument, validId } from './authorization';
import { requestDocumentDeletion, runDocumentCleanup, retentionEligible, RETENTION } from './documentCleanup';
import { extractPdfChunks } from './documentText';

const BUCKET = 'demo-hands.appspot.com';
const MAX_BYTES = 10 * 1024 * 1024;
const CATEGORIES = new Set(['IEP', 'evaluation', 'therapy', 'medical', 'other']);
export const DOCUMENT_CONSENT_VERSION = 3;
export const DOCUMENT_PROCESSING_MODE = 'local-only';

function localOnly() {
  const host = process.env.FIREBASE_STORAGE_EMULATOR_HOST;
  if (process.env.FUNCTIONS_EMULATOR !== 'true' ||
      !['127.0.0.1:9199', 'localhost:9199', '127.0.0.1:19199', 'localhost:19199'].includes(host || '') ||
      (process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT) !== 'demo-hands') {
    throw new HttpsError('failed-precondition', 'Local document storage is unavailable.');
  }
}

function identity(uidValue: string | undefined, data: unknown, required: string[], optional: string[] = []) {
  const uid = authenticatedUid(uidValue);
  localOnly();
  const value = exactData(data, ['childId', ...required], optional);
  const childId = value.childId;
  if (!validId(childId)) throw new HttpsError('invalid-argument', 'Invalid child.');
  return { uid, childId, data: value };
}

function documentId(data: Record<string, unknown>) {
  if (!validId(data.documentId)) throw new HttpsError('invalid-argument', 'Invalid document.');
  return data.documentId;
}

function refs(uid: string, childId: string, id?: string) {
  const db = getFirestore();
  const child = db.doc(`users/${uid}/children/${childId}`);
  const quota = db.doc(`documentQuotas/${uid}/children/${childId}`);
  const record = id ? child.collection('documents').doc(id) : child.collection('documents').doc();
  return { child, quota, record };
}

function file(uid: string, childId: string, id: string) {
  return getStorage().bucket(BUCKET).file(documentPath(uid, childId, id));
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
  await requireChild(getFirestore(), uid, childId);
}

async function fail(uid: string, childId: string, id: string, code: string, message: string,
  generation?: string | number, expectedAttempt?: string) {
  const { record, quota } = refs(uid, childId, id);
  const existing = await record.get();
  if (!existing.exists || existing.get('storagePath') !== documentPath(uid, childId, id) ||
      !['uploading', 'validating', 'processing'].includes(existing.get('status'))) return;
  const attempt = expectedAttempt ?? existing.get('attemptId');
  const targetGeneration = generation ?? await currentGeneration(uid, childId, id);
  const changed = await getFirestore().runTransaction(async tx => {
    const [snap, count] = await Promise.all([tx.get(record), tx.get(quota)]);
    if (!snap.exists || !['uploading', 'validating', 'processing'].includes(snap.get('status')) || snap.get('attemptId') !== attempt ||
        snap.get('storagePath') !== documentPath(uid, childId, id)) return false;
    tx.update(record, { status: 'failed', slotHeld: false, workerLeaseUntil: FieldValue.delete(),
      errorCode: code, errorMessage: message, updatedAt: FieldValue.serverTimestamp() });
    tx.set(quota, { count: Math.max(0, (count.get('count') || 0) - 1) }, { merge: true });
    return true;
  });
  if (changed) await deleteGeneration(uid, childId, id, targetGeneration);
}

async function stale(uid: string, childId: string) {
  const documents = refs(uid, childId).child.collection('documents');
  const list = await documents.where('status', 'in', ['uploading', 'validating', 'processing', 'failed'])
    .limit(RETENTION.batchSize).get();
  for (const snap of list.docs) {
    if (!retentionEligible(snap.data(), Date.now())) continue;
    const identity = { uid, childId, documentId: snap.id };
    if (await requestDocumentDeletion(getFirestore(), identity, 'retention') === 'pending')
      await runDocumentCleanup(getFirestore(), getStorage().bucket(BUCKET), identity);
  }
}

export const reconcileDocuments = onCall({ region: 'us-central1' }, async request => {
  const { uid, childId } = identity(request.auth?.uid, request.data, []);
  await owns(uid, childId);
  await stale(uid, childId);
  return { ok: true };
});

export const documentUploadPolicy = onCall({ region: 'us-central1' }, async request => {
  const { uid, childId } = identity(request.auth?.uid, request.data, []);
  await owns(uid, childId);
  return { consentVersion: DOCUMENT_CONSENT_VERSION, processingMode: DOCUMENT_PROCESSING_MODE,
    storage: 'Firebase development emulators' };
});

export const reserveDocument = onCall({ region: 'us-central1' }, async request => {
  const { uid, childId, data } = identity(request.auth?.uid, request.data,
    ['originalFilename', 'sizeBytes', 'category', 'consentVersion', 'processingMode'], ['documentId']);
  const originalFilename = data.originalFilename;
  const sizeBytes = data.sizeBytes;
  const category = data.category;
  if (typeof originalFilename !== 'string' || !/^[^/\\\x00-\x1f\x7f]{1,196}\.pdf$/i.test(originalFilename.trim()) ||
      originalFilename.trim().length > 200 || !originalFilename.trim().slice(0, -4).trim() ||
      /^https?:/i.test(originalFilename.trim()) ||
      typeof sizeBytes !== 'number' || !Number.isInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > MAX_BYTES ||
      typeof category !== 'string' || !CATEGORIES.has(category) || data.consentVersion !== DOCUMENT_CONSENT_VERSION ||
      data.processingMode !== DOCUMENT_PROCESSING_MODE) {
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
      category, sizeBytes, contentType: 'application/pdf', storagePath: documentPath(uid, childId, record.id),
      status: 'uploading', slotHeld: true, attemptId,
      consentReceipt: { version: DOCUMENT_CONSENT_VERSION, processingMode: DOCUMENT_PROCESSING_MODE,
        acknowledgedAt: FieldValue.serverTimestamp() }, updatedAt: FieldValue.serverTimestamp(),
    };
    if (retryId) tx.update(record, { ...fields, errorCode: FieldValue.delete(), errorMessage: FieldValue.delete() });
    else tx.create(record, { ...fields, createdAt: FieldValue.serverTimestamp() });
    tx.set(quota, { count: (countSnap.get('count') || 0) + 1 }, { merge: true });
  });
  return { documentId: record.id, attemptId };
});

export const heartbeatDocumentUpload = onCall({ region: 'us-central1' }, async request => {
  const { uid, childId, data } = identity(request.auth?.uid, request.data, ['documentId', 'attemptId']);
  const id = documentId(data);
  if (typeof data.attemptId !== 'string' || !/^[0-9a-f-]{36}$/.test(data.attemptId))
    throw new HttpsError('invalid-argument', 'Invalid upload.');
  await owns(uid, childId);
  const record = refs(uid, childId, id).record;
  await getFirestore().runTransaction(async tx => {
    const snap = await tx.get(record);
    if (!snap.exists || snap.get('status') !== 'uploading' || snap.get('attemptId') !== data.attemptId ||
        snap.get('storagePath') !== documentPath(uid, childId, id))
      throw new HttpsError('not-found', 'Resource unavailable.');
    tx.update(record, { updatedAt: FieldValue.serverTimestamp() });
  });
  return { ok: true };
});

async function finalize(uid: string, childId: string, id: string, eventAttempt?: string, eventGeneration?: string | number) {
  const { child, record } = refs(uid, childId, id);
  const job = child.collection('documentDeletionJobs').doc(id);
  const workerToken = randomUUID();
  const start = await getFirestore().runTransaction(async tx => {
    const [childSnap, snap, deletion] = await Promise.all([tx.get(child), tx.get(record), tx.get(job)]);
    if (!childSnap.exists || deletion.exists || !snap.exists || snap.get('storagePath') !== documentPath(uid, childId, id) ||
        snap.get('status') === 'deleting' || snap.get('status') === 'failed') return { kind: 'cleanup' as const };
    if (eventAttempt !== undefined && eventAttempt !== snap.get('attemptId')) return { kind: 'cleanup' as const };
    if (['ready', 'needs-ocr'].includes(snap.get('status'))) return { kind: 'done' as const };
    if (['validating', 'processing'].includes(snap.get('status')) &&
        snap.get('workerLeaseUntil')?.toMillis() > Date.now()) return { kind: 'done' as const };
    if (snap.get('consentReceipt.version') !== DOCUMENT_CONSENT_VERSION ||
        snap.get('consentReceipt.processingMode') !== DOCUMENT_PROCESSING_MODE) return { kind: 'done' as const };
    tx.update(record, { status: 'validating', workerToken,
      workerLeaseUntil: Timestamp.fromMillis(Date.now() + RETENTION.workerLeaseMs), updatedAt: FieldValue.serverTimestamp() });
    return { kind: 'validate' as const, attemptId: snap.get('attemptId') as string };
  });
  if (start.kind === 'cleanup') {
    await deleteGeneration(uid, childId, id, eventGeneration);
    // A delayed finalize can race the first storage pass. A tombstone keeps
    // canonical compensating deletion safe because the ID cannot be reused.
    if ((await job.get()).exists) await file(uid, childId, id).delete({ ignoreNotFound: true });
    return;
  }
  if (start.kind === 'done') return;
  try {
    const object = file(uid, childId, id);
    const [metadata] = await object.getMetadata();
    if (eventGeneration !== undefined && String(metadata.generation) !== String(eventGeneration)) return;
    if (metadata.metadata?.attemptId !== start.attemptId) {
      await fail(uid, childId, id, 'interrupted', 'Upload interrupted. Reselect the PDF to retry.', metadata.generation, start.attemptId);
      return;
    }
    const size = Number(metadata.size);
    const reserved = await record.get();
    if (!Number.isInteger(size) || size < 1 || size > MAX_BYTES || metadata.contentType !== 'application/pdf' ||
        reserved.get('attemptId') !== start.attemptId || reserved.get('sizeBytes') !== size) {
      await fail(uid, childId, id, 'invalid-file', 'Choose a PDF up to 10 MiB.', metadata.generation, start.attemptId); return;
    }
    const [bytes] = await object.download();
    if (bytes.length !== size || bytes.subarray(0, 5).toString('ascii') !== '%PDF-') {
      await fail(uid, childId, id, 'invalid-file', 'The file is not a valid PDF.', metadata.generation, start.attemptId); return;
    }
    try {
      const pdf = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: false });
      if (pdf.getPageCount() < 1) throw new Error('empty');
    } catch {
      await fail(uid, childId, id, 'invalid-pdf', 'The PDF is corrupted or encrypted. Choose another file.', metadata.generation, start.attemptId); return;
    }
    const processing = await getFirestore().runTransaction(async tx => {
      const [snap, deletion] = await Promise.all([tx.get(record), tx.get(job)]);
      if (deletion.exists || !snap.exists || snap.get('workerToken') !== workerToken || snap.get('status') !== 'validating') return false;
      tx.update(record, { status: 'processing', updatedAt: FieldValue.serverTimestamp() });
      return true;
    });
    if (!processing) return;
    const { pageCount, chunks } = await extractPdfChunks(bytes);
    // Publish the entire bounded index and ready status in one transaction.
    // A deletion or retry changes the parent and prevents late worker writes.
    await getFirestore().runTransaction(async tx => {
      const [snap, deletion] = await Promise.all([tx.get(record), tx.get(job)]);
      if (!deletion.exists && snap.exists && snap.get('status') === 'processing' && snap.get('workerToken') === workerToken && snap.get('attemptId') === start.attemptId &&
          snap.get('storagePath') === documentPath(uid, childId, id)) {
        chunks.forEach((chunk, index) => tx.set(record.collection('chunks').doc(`chunk-${index + 1}`),
          { ...chunk, attemptId: start.attemptId }));
        tx.update(record, { status: chunks.length ? 'ready' : 'needs-ocr', pageCount, chunkCount: chunks.length,
          sizeBytes: size, contentType: metadata.contentType, workerToken: FieldValue.delete(),
          workerLeaseUntil: FieldValue.delete(), updatedAt: FieldValue.serverTimestamp() });
      }
    });
  } catch (error) {
    if ((error as { code?: number }).code === 404) return; // The client can still be uploading.
    await fail(uid, childId, id, 'processing-error', 'PDF processing could not finish (limit: 200 pages / 400 chunks). Reselect the file to retry.', undefined, start.attemptId);
  }
}

export const finalizeDocument = onCall({ region: 'us-central1', timeoutSeconds: 60 }, async request => {
  const { uid, childId, data } = identity(request.auth?.uid, request.data, ['documentId']);
  const id = documentId(data);
  await owns(uid, childId);
  const snapshot = await refs(uid, childId, id).record.get();
  if (snapshot.exists && snapshot.get('storagePath') !== documentPath(uid, childId, id))
    throw new HttpsError('not-found', 'Resource unavailable.');
  if (snapshot.exists) await finalize(uid, childId, id);
  return { ok: true };
});

export const onDocumentStored = onObjectFinalized({ bucket: BUCKET, region: 'us-central1', memory: '512MiB' }, async event => {
  localOnly();
  if (event.data.bucket !== BUCKET) return;
  const match = /^users\/([A-Za-z0-9_-]{1,128})\/children\/([A-Za-z0-9_-]{1,128})\/documents\/([A-Za-z0-9_-]{1,128})\/original\.pdf$/.exec(event.data.name || '');
  if (match && typeof event.data.metadata?.attemptId === 'string' && event.data.metadata.attemptId.length <= 128)
    await finalize(match[1], match[2], match[3], event.data.metadata.attemptId, event.data.generation);
});

export const cancelDocument = onCall({ region: 'us-central1' }, async request => {
  const { uid, childId, data } = identity(request.auth?.uid, request.data, ['documentId']);
  await requireDocument(getFirestore(), uid, childId, documentId(data));
  await fail(uid, childId, documentId(data), 'cancelled', 'Upload cancelled. Reselect the PDF to retry.');
  return { ok: true };
});

export const deleteDocument = onCall({ region: 'us-central1' }, async request => {
  const { uid, childId, data } = identity(request.auth?.uid, request.data, ['documentId']);
  await owns(uid, childId);
  const id = documentId(data);
  const deletionIdentity = { uid, childId, documentId: id };
  const requested = await requestDocumentDeletion(getFirestore(), deletionIdentity, 'owner');
  if (requested === 'missing') return { status: 'completed' };
  const result = await runDocumentCleanup(getFirestore(), getStorage().bucket(BUCKET), deletionIdentity, [], true);
  return { status: result.status };
});
