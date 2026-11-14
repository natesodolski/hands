import type { DocumentPickerAsset } from 'expo-document-picker';
import { getAuth } from 'firebase/auth';
import { collection, doc, onSnapshot, orderBy, query, updateDoc, serverTimestamp, type Unsubscribe } from 'firebase/firestore';
import { ref, uploadBytesResumable, type UploadTask } from 'firebase/storage';
import { documentCallable } from './documentFunctions';
import { db, firebaseApp, storage } from './firebaseConfig';
import { type ChildDocumentMetadata, validChildId } from './childProfiles';
import { useFirebaseEmulators } from './emulators';
import { type UploadPolicy, validUploadPolicy } from './documentConsent';

export const MAX_PDF_BYTES = 10 * 1024 * 1024;
export type Category = ChildDocumentMetadata['category'];
export type DocumentRecord = ChildDocumentMetadata & { id: string };

function localUid() {
  if (!useFirebaseEmulators || firebaseApp.options.projectId !== 'demo-hands' || firebaseApp.options.storageBucket !== 'demo-hands.appspot.com') {
    throw new Error('Local document storage is disabled.');
  }
  const uid = getAuth(firebaseApp).currentUser?.uid;
  if (!uid) throw new Error('Sign in to manage documents.');
  return uid;
}

function documentPath(uid: string, childId: string, documentId?: string) {
  if (!validChildId(childId) || (documentId && !validChildId(documentId))) throw new Error('Invalid document location.');
  const base = `users/${uid}/children/${childId}/documents`;
  return documentId ? `${base}/${documentId}` : base;
}

export function listenDocuments(childId: string, onItems: (items: DocumentRecord[], offline: boolean) => void, onError: () => void): Unsubscribe {
  const uid = localUid();
  return onSnapshot(query(collection(db, documentPath(uid, childId)), orderBy('createdAt', 'desc')),
    { includeMetadataChanges: true },
    snapshot => {
      if (getAuth(firebaseApp).currentUser?.uid !== uid) return;
      onItems(snapshot.docs.map(item => ({ id: item.id, ...item.data() } as DocumentRecord)), snapshot.metadata.fromCache);
    }, onError);
}

export async function reconcile(childId: string) {
  localUid();
  await documentCallable<{ childId: string }, { ok: boolean }>('reconcileDocuments')({ childId });
}

export async function getUploadPolicy(childId: string): Promise<UploadPolicy> {
  localUid();
  const result = await documentCallable<{ childId: string }, unknown>('documentUploadPolicy')({ childId });
  if (!validUploadPolicy(result.data)) throw new Error('Upload processing configuration is unavailable.');
  return result.data;
}

export function validatePickedPdf(asset: DocumentPickerAsset) {
  if (!asset.name || !/\.pdf$/i.test(asset.name) || asset.size === undefined || asset.size < 1 || asset.size > MAX_PDF_BYTES ||
      (asset.mimeType && asset.mimeType !== 'application/pdf' && asset.mimeType !== 'application/octet-stream')) {
    throw new Error('Choose a PDF up to 10 MiB.');
  }
}

export async function uploadDocument(childId: string, asset: DocumentPickerAsset, category: Category,
  retryId: string | undefined, policy: UploadPolicy, acknowledged: boolean,
  onProgress: (fraction: number) => void, onTask: (task: UploadTask) => void,
  isCancelled: () => boolean): Promise<void> {
  if (!acknowledged || !validUploadPolicy(policy)) throw new Error('Acknowledge this PDF upload first.');
  validatePickedPdf(asset);
  const uid = localUid();
  const result = await documentCallable<object, { documentId: string; attemptId: string }>('reserveDocument')({
    childId, ...(retryId ? { documentId: retryId } : {}),
    originalFilename: asset.name, sizeBytes: asset.size, category,
    consentVersion: policy.consentVersion, processingMode: policy.processingMode,
  });
  const documentId = result.data.documentId;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  try {
    if (isCancelled()) throw new Error('cancelled');
    const bytes = asset.file || await (await fetch(asset.uri)).blob();
    if (isCancelled()) throw new Error('cancelled');
    const task = uploadBytesResumable(ref(storage, `${documentPath(uid, childId, documentId)}/original.pdf`), bytes, {
      contentType: 'application/pdf', customMetadata: { attemptId: result.data.attemptId },
    });
    onTask(task);
    heartbeat = setInterval(() => {
      void documentCallable<object, { ok: boolean }>('heartbeatDocumentUpload')({
        childId, documentId, attemptId: result.data.attemptId,
      }).catch(() => { /* Reconciliation handles interrupted uploads. */ });
    }, 5 * 60 * 1000);
    await new Promise<void>((resolve, reject) => task.on('state_changed',
      snapshot => onProgress(snapshot.bytesTransferred / snapshot.totalBytes), reject, resolve));
    if (isCancelled()) throw new Error('cancelled');
    await documentCallable<object, { ok: boolean }>('finalizeDocument')({ childId, documentId });
  } catch (error) {
    try { await documentCallable<object, { ok: boolean }>('cancelDocument')({ childId, documentId }); } catch { /* Reconcile on next visit. */ }
    throw error;
  } finally {
    if (heartbeat) clearInterval(heartbeat);
  }
}

export async function editDocument(childId: string, id: string, fields: { displayName?: string; category?: Category }) {
  const uid = localUid();
  if (fields.displayName !== undefined && (!fields.displayName.trim() || fields.displayName.trim().length > 120)) {
    throw new Error('Enter a name up to 120 characters.');
  }
  await updateDoc(doc(db, documentPath(uid, childId, id)), {
    ...(fields.displayName !== undefined ? { displayName: fields.displayName.trim() } : {}),
    ...(fields.category !== undefined ? { category: fields.category } : {}), updatedAt: serverTimestamp(),
  });
}

export async function deleteDocument(childId: string, documentId: string): Promise<'completed' | 'pending'> {
  localUid();
  const result = await documentCallable<object, { status: 'completed' | 'pending' }>('deleteDocument')({ childId, documentId });
  return result.data.status;
}
