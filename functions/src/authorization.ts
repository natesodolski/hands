import type { Firestore } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';

export const VALID_ID = /^[A-Za-z0-9_-]{1,128}$/;

export function authenticatedUid(uid: string | undefined): string {
  if (!uid || !/^[^/\\]{1,128}$/.test(uid) || uid === '.' || uid === '..')
    throw new HttpsError('unauthenticated', 'Sign in to continue.');
  return uid;
}

export function exactData(data: unknown, required: string[], optional: string[] = []): Record<string, unknown> {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new HttpsError('invalid-argument', 'Invalid request.');
  const fields = data as Record<string, unknown>;
  if (required.some(key => !Object.hasOwn(fields, key)) ||
      Object.keys(fields).some(key => !required.includes(key) && !optional.includes(key))) {
    throw new HttpsError('invalid-argument', 'Invalid request.');
  }
  return fields;
}

export function validId(value: unknown): value is string {
  return typeof value === 'string' && VALID_ID.test(value);
}

export function childReference(database: Firestore, uid: string, childId: string) {
  return database.doc(`users/${uid}/children/${childId}`);
}

export async function requireChild(database: Firestore, uid: string, childId: string) {
  const child = childReference(database, uid, childId);
  if (!(await child.get()).exists) throw new HttpsError('not-found', 'Resource unavailable.');
  return child;
}

export function documentPath(uid: string, childId: string, documentId: string): string {
  return `users/${uid}/children/${childId}/documents/${documentId}/original.pdf`;
}

export async function requireDocument(database: Firestore, uid: string, childId: string, documentId: string) {
  const child = await requireChild(database, uid, childId);
  const record = child.collection('documents').doc(documentId);
  const snapshot = await record.get();
  if (!snapshot.exists || snapshot.get('storagePath') !== documentPath(uid, childId, documentId)) {
    throw new HttpsError('not-found', 'Resource unavailable.');
  }
  return { child, record, snapshot };
}
