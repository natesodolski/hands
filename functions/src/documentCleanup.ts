import { FieldValue, Timestamp, type Firestore, type DocumentReference } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { randomUUID } from 'node:crypto';
import { documentPath, validId } from './authorization';

const retentionOverrides = {
  HANDS_ABANDONED_UPLOAD_HOURS: process.env.HANDS_ABANDONED_UPLOAD_HOURS,
  HANDS_FAILED_DOCUMENT_DAYS: process.env.HANDS_FAILED_DOCUMENT_DAYS,
  HANDS_DOCUMENT_WORKER_LEASE_MINUTES: process.env.HANDS_DOCUMENT_WORKER_LEASE_MINUTES,
  HANDS_DOCUMENT_TOMBSTONE_DAYS: process.env.HANDS_DOCUMENT_TOMBSTONE_DAYS,
  HANDS_DOCUMENT_CLEANUP_BATCH_SIZE: process.env.HANDS_DOCUMENT_CLEANUP_BATCH_SIZE,
};

function setting(name: keyof typeof retentionOverrides, fallback: number, minimum: number, maximum: number) {
  const raw = retentionOverrides[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < minimum || value > maximum) throw new Error('invalid-retention-configuration');
  return value;
}

export const RETENTION = Object.freeze({
  abandonedUploadMs: setting('HANDS_ABANDONED_UPLOAD_HOURS', 24, 1, 72) * 60 * 60 * 1000,
  failedMs: setting('HANDS_FAILED_DOCUMENT_DAYS', 7, 1, 30) * 24 * 60 * 60 * 1000,
  workerLeaseMs: setting('HANDS_DOCUMENT_WORKER_LEASE_MINUTES', 5, 1, 60) * 60 * 1000,
  tombstoneMs: setting('HANDS_DOCUMENT_TOMBSTONE_DAYS', 30, 8, 90) * 24 * 60 * 60 * 1000,
  localEventWindowMs: 7 * 24 * 60 * 60 * 1000,
  batchSize: setting('HANDS_DOCUMENT_CLEANUP_BATCH_SIZE', 50, 1, 200),
  maxBackoffMs: 24 * 60 * 60 * 1000,
});

export type DocumentIdentity = { uid: string; childId: string; documentId: string };
type Bucket = ReturnType<ReturnType<typeof getStorage>['bucket']>;
// Future adapters must resolve provider IDs from trusted server records and verify
// document ownership. No provider resources are created by the current PDF flow.
export interface FutureDocumentCleanupAdapter {
  id: string;
  removeDocumentResources(identity: DocumentIdentity): Promise<void>;
}

function paths(db: Firestore, identity: DocumentIdentity) {
  const { uid, childId, documentId } = identity;
  if (!validId(childId) || !validId(documentId) || !/^[^/\\]{1,128}$/.test(uid)) throw new Error('invalid-identity');
  const child = db.doc(`users/${uid}/children/${childId}`);
  return {
    child,
    record: child.collection('documents').doc(documentId),
    job: child.collection('documentDeletionJobs').doc(documentId),
    quota: db.doc(`documentQuotas/${uid}/children/${childId}`),
    object: documentPath(uid, childId, documentId),
  };
}

function isMissing(error: unknown) {
  const code = (error as { code?: number | string })?.code;
  return code === 404 || code === '404' || code === 'storage/object-not-found';
}

export function retentionEligible(data: Record<string, unknown>, nowMs: number): boolean {
  const status = data.status;
  const updated = data.updatedAt as Timestamp | undefined;
  if (!updated || typeof updated.toMillis !== 'function') return false;
  const age = nowMs - updated.toMillis();
  if (status === 'uploading') return age >= RETENTION.abandonedUploadMs;
  if (status === 'validating' || status === 'processing') {
    const lease = data.workerLeaseUntil as Timestamp | undefined;
    return !!lease && typeof lease.toMillis === 'function' && lease.toMillis() < nowMs && age >= RETENTION.abandonedUploadMs;
  }
  if (status === 'failed') return age >= RETENTION.failedMs;
  return false;
}

export async function requestDocumentDeletion(db: Firestore, identity: DocumentIdentity, reason: 'owner' | 'retention', nowMs = Date.now()) {
  const { child, record, job, quota, object } = paths(db, identity);
  return db.runTransaction(async tx => {
    const [childSnap, snap, jobSnap, count] = await Promise.all([tx.get(child), tx.get(record), tx.get(job), tx.get(quota)]);
    if (!childSnap.exists && !snap.exists && !jobSnap.exists) return 'missing' as const;
    if (jobSnap.exists) return jobSnap.get('status') === 'completed' ? 'completed' as const : 'pending' as const;
    if (!snap.exists || snap.get('storagePath') !== object) return 'missing' as const;
    if (reason === 'retention' && !retentionEligible(snap.data() || {}, nowMs)) return 'ineligible' as const;
    tx.update(record, { status: 'deleting', slotHeld: false, updatedAt: FieldValue.serverTimestamp(),
      errorCode: FieldValue.delete(), errorMessage: FieldValue.delete() });
    if (snap.get('slotHeld') === true) tx.set(quota, { count: Math.max(0, (count.get('count') || 0) - 1) }, { merge: true });
    tx.create(job, { status: 'pending', reason, steps: {}, attempts: 0, nextAttemptAt: Timestamp.fromMillis(0),
      leaseUntil: Timestamp.fromMillis(0), createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    return 'pending' as const;
  });
}

async function deleteDescendants(ref: DocumentReference): Promise<void> {
  for (const collection of await ref.listCollections()) {
    for (;;) {
      const page = await collection.limit(RETENTION.batchSize).get();
      if (page.empty) break;
      for (const snap of page.docs) {
        await deleteDescendants(snap.ref);
        await snap.ref.delete();
      }
    }
  }
}

export async function runDocumentCleanup(db: Firestore, bucket: Bucket, identity: DocumentIdentity,
  adapters: FutureDocumentCleanupAdapter[] = [], force = false, nowMs = Date.now()) {
  if (adapters.some(adapter => !validId(adapter.id)) || new Set(adapters.map(adapter => adapter.id)).size !== adapters.length)
    throw new Error('invalid-cleanup-adapters');
  const { record, job, object } = paths(db, identity);
  const token = randomUUID();
  const claim = await db.runTransaction(async tx => {
    const snap = await tx.get(job);
    if (!snap.exists || snap.get('status') === 'completed') return 'completed' as const;
    if (snap.get('status') !== 'pending') return 'pending' as const;
    if ((snap.get('leaseUntil') as Timestamp | undefined)?.toMillis()! > nowMs) return 'pending' as const;
    if (!force && (snap.get('nextAttemptAt') as Timestamp | undefined)?.toMillis()! > nowMs) return 'pending' as const;
    tx.update(job, { leaseToken: token, leaseUntil: Timestamp.fromMillis(nowMs + RETENTION.workerLeaseMs),
      updatedAt: FieldValue.serverTimestamp() });
    return 'claimed' as const;
  });
  if (claim !== 'claimed') return { status: claim };
  const step = async (name: string, action: () => Promise<void>) => {
    const snap = await job.get();
    if (snap.get('steps')?.[name] === true) return;
    await action();
    await db.runTransaction(async tx => {
      const current = await tx.get(job);
      if (current.get('leaseToken') !== token) throw new Error('cleanup-lease-lost');
      tx.update(job, { [`steps.${name}`]: true,
        leaseUntil: Timestamp.fromMillis(Date.now() + RETENTION.workerLeaseMs), updatedAt: FieldValue.serverTimestamp() });
    });
  };
  const removeFile = async () => {
    try { await bucket.file(object).delete({ ignoreNotFound: true }); }
    catch (error) { if (!isMissing(error)) throw error; }
  };
  try {
    await step('storage', removeFile);
    await step('descendants', () => deleteDescendants(record));
    for (const adapter of adapters) {
      await step(`adapter_${adapter.id}`, () => adapter.removeDocumentResources(identity));
    }
    // Recheck both systems in case an upload or worker was already in flight.
    await removeFile();
    await deleteDescendants(record);
    const finished = await db.runTransaction(async tx => {
      const [jobSnap, recordSnap] = await Promise.all([tx.get(job), tx.get(record)]);
      if (jobSnap.get('leaseToken') !== token || jobSnap.get('status') !== 'pending') return false;
      if (recordSnap.exists && recordSnap.get('status') !== 'deleting') throw new Error('deletion-state-changed');
      if (recordSnap.exists) tx.delete(record);
      tx.set(job, { status: 'completed', completedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
        steps: FieldValue.delete(), reason: FieldValue.delete(), leaseToken: FieldValue.delete(),
        leaseUntil: FieldValue.delete(), nextAttemptAt: FieldValue.delete(), attempts: FieldValue.delete() }, { merge: true });
      return true;
    });
    return { status: finished ? 'completed' as const : 'pending' as const };
  } catch {
    await db.runTransaction(async tx => {
      const [snap, recordSnap] = await Promise.all([tx.get(job), tx.get(record)]);
      if (snap.get('leaseToken') !== token || snap.get('status') !== 'pending') return;
      const attempts = (snap.get('attempts') || 0) + 1;
      const delay = Math.min(RETENTION.maxBackoffMs, 60_000 * 2 ** Math.min(attempts - 1, 10));
      tx.update(job, { attempts, nextAttemptAt: Timestamp.fromMillis(Date.now() + delay),
        leaseUntil: Timestamp.fromMillis(0), leaseToken: FieldValue.delete(), updatedAt: FieldValue.serverTimestamp() });
      if (recordSnap.exists) tx.update(record, { errorCode: 'delete-pending', errorMessage: 'Deletion pending. Retry later.',
        updatedAt: FieldValue.serverTimestamp() });
    });
    return { status: 'pending' as const };
  }
}

export async function pruneCompletedTombstone(db: Firestore, identity: DocumentIdentity, nowMs = Date.now()) {
  const { job } = paths(db, identity);
  return db.runTransaction(async tx => {
    const snap = await tx.get(job);
    const completed = snap.get('completedAt') as Timestamp | undefined;
    if (RETENTION.tombstoneMs <= RETENTION.localEventWindowMs || snap.get('status') !== 'completed' ||
        !completed || nowMs - completed.toMillis() < RETENTION.tombstoneMs) return false;
    tx.delete(job);
    return true;
  });
}
