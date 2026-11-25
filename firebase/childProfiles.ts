import { getAuth } from 'firebase/auth';
import {
  collection, doc, getDoc, getDocFromServer, getDocs, runTransaction, serverTimestamp,
  type CollectionReference, type DocumentReference, type Timestamp,
} from 'firebase/firestore';
import { db, firebaseApp } from './firebaseConfig';

export type ChildQuestionnaire = Record<string, unknown>;
export type ChildProfile = {
  id: string;
  displayName: string;
  questionnaire: ChildQuestionnaire;
  schemaVersion: 1;
  createdAt: Timestamp;
  updatedAt: Timestamp;
};
export type ChildDocumentMetadata = {
  originalFilename: string;
  displayName: string;
  category: 'IEP' | 'evaluation' | 'therapy' | 'medical' | 'other';
  contentType: string;
  sizeBytes: number;
  storagePath: string;
  status: 'uploading' | 'validating' | 'processing' | 'ready' | 'needs-ocr' | 'uploaded' | 'failed' | 'deleting';
  slotHeld: boolean;
  attemptId: string;
  errorCode?: string;
  errorMessage?: string;
  consentReceipt: { version: 2; processingMode: 'local-only'; acknowledgedAt: Timestamp };
  createdAt: Timestamp;
  updatedAt: Timestamp;
};

export const INITIAL_CHILD_ID = 'primary';
export const MAX_CHILD_PROFILE_NAME_LENGTH = 120;
const ID = /^[A-Za-z0-9_-]{1,128}$/;

function requireProfileName(value: string): string {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > MAX_CHILD_PROFILE_NAME_LENGTH) throw new Error('Enter a profile name between 1 and 120 characters.');
  return name;
}

export function validChildId(value: unknown): value is string {
  return typeof value === 'string' && ID.test(value);
}

function requireId(value: unknown): string {
  if (!validChildId(value)) throw new Error('Invalid profile identifier.');
  return value;
}

export function signedInUid(): string {
  const uid = getAuth(firebaseApp).currentUser?.uid;
  if (!uid) throw new Error('Authentication required.');
  return uid;
}

export function userRef(): DocumentReference {
  return doc(db, 'users', signedInUid());
}

export function childrenRef(): CollectionReference {
  return collection(userRef(), 'children');
}

export function childRef(childId: string): DocumentReference {
  return doc(childrenRef(), requireId(childId));
}

export function documentsRef(childId: string): CollectionReference {
  return collection(childRef(childId), 'documents');
}

export function documentRef(childId: string, documentId: string): DocumentReference {
  return doc(documentsRef(childId), requireId(documentId));
}

export function messagesRef(childId: string): CollectionReference {
  return collection(childRef(childId), 'conversations', 'default', 'messages');
}

export function messageRef(childId: string, messageId: string): DocumentReference {
  return doc(messagesRef(childId), requireId(messageId));
}

function isQuestionnaire(value: unknown): value is ChildQuestionnaire {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function displayName(questionnaire: ChildQuestionnaire): string {
  for (const key of ['childName', 'nickname', 'name']) {
    const value = questionnaire[key];
    if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 120);
  }
  return 'Child profile';
}

function decodeChild(id: string, data: Record<string, unknown> | undefined): ChildProfile | null {
  if (!data || !isQuestionnaire(data.questionnaire) ||
    (data.schemaVersion !== undefined && data.schemaVersion !== 1)) return null;
  return {
    id, displayName: typeof data.displayName === 'string' ? data.displayName : 'Child profile',
    questionnaire: data.questionnaire, schemaVersion: 1,
    createdAt: data.createdAt as Timestamp, updatedAt: data.updatedAt as Timestamp,
  };
}

export async function loadChildProfile(childId: string): Promise<ChildProfile | null> {
  const snapshot = await getDoc(childRef(childId));
  return snapshot.exists() ? decodeChild(snapshot.id, snapshot.data()) : null;
}

export async function listChildProfiles(): Promise<ChildProfile[]> {
  const uid = signedInUid();
  const snapshot = await getDocs(childrenRef());
  if (signedInUid() !== uid) throw new Error('Account changed.');
  return snapshot.docs.flatMap(record => {
    const child = validChildId(record.id) ? decodeChild(record.id, record.data()) : null;
    return child ? [child] : [];
  }).sort((a, b) => a.displayName.localeCompare(b.displayName) || a.id.localeCompare(b.id));
}

// The old questionnaire is users/{uid}.questionnaire. This transaction never replaces an
// existing child. A retry can safely repair a missing activeChildId after a partial rollout.
export async function migrateLegacyQuestionnaire(): Promise<string | null> {
  const parent = userRef();
  const childForParent = (childId: string) => doc(collection(parent, 'children'), requireId(childId));
  const initial = childForParent(INITIAL_CHILD_ID);
  return runTransaction(db, async transaction => {
    const parentSnapshot = await transaction.get(parent);
    const parentData = parentSnapshot.data();
    const active = parentData?.activeChildId === undefined || parentData?.activeChildId === null ? null : requireId(parentData.activeChildId);
    const activeSnapshot = active ? await transaction.get(childForParent(active)) : null;
    if (activeSnapshot?.exists()) return active;
    const legacy = parentData?.questionnaire;
    if (!isQuestionnaire(legacy)) return null;
    const initialSnapshot = active === INITIAL_CHILD_ID ? activeSnapshot! : await transaction.get(initial);
    if (!initialSnapshot.exists()) {
      transaction.set(initial, {
        displayName: displayName(legacy), questionnaire: legacy, schemaVersion: 1,
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
    }
    transaction.set(parent, { activeChildId: INITIAL_CHILD_ID, childProfileSchemaVersion: 1 }, { merge: true });
    return INITIAL_CHILD_ID;
  });
}

export type ActiveChildResult =
  | { status: 'ready'; child: ChildProfile }
  | { status: 'missing' }
  | { status: 'legacy'; questionnaire: ChildQuestionnaire };

export async function loadActiveChild(): Promise<ActiveChildResult> {
  const parentReference = userRef();
  const parent = await getDoc(parentReference);
  if (signedInUid() !== parentReference.id) throw new Error('Account changed.');
  let childId = parent.data()?.activeChildId;
  if (childId !== undefined && childId !== null) {
    const child = await loadChildProfile(requireId(childId));
    if (child) return { status: 'ready', child };
  }
  const legacy = parent.data()?.questionnaire;
  if (!isQuestionnaire(legacy)) {
    if (childId !== undefined && childId !== null) throw new Error('Active child profile unavailable.');
    return { status: 'missing' };
  }
  if (signedInUid() !== parentReference.id) throw new Error('Account changed.');
  try {
    childId = await migrateLegacyQuestionnaire();
  } catch (error) {
    // A legacy read is permitted only after the server confirms both possible children are absent.
    const selectedId = childId === undefined || childId === null ? INITIAL_CHILD_ID : requireId(childId);
    const [selected, initial] = await Promise.all([
      getDocFromServer(childRef(selectedId)), getDocFromServer(childRef(INITIAL_CHILD_ID)),
    ]);
    if (!selected.exists() && !initial.exists()) return { status: 'legacy', questionnaire: legacy };
    throw error;
  }
  if (!childId) return { status: 'missing' };
  if (signedInUid() !== parentReference.id) throw new Error('Account changed.');
  const child = await loadChildProfile(requireId(childId));
  if (!child) throw new Error('Active child profile unavailable.');
  return { status: 'ready', child };
}

async function createProfile(questionnaire: ChildQuestionnaire, name: string, allowAdditional: boolean): Promise<string> {
  const parent = userRef();
  const candidate = doc(childrenRef());
  await runTransaction(db, async transaction => {
    const parentSnapshot = await transaction.get(parent);
    if (signedInUid() !== parent.id) throw new Error('Account changed.');
    const data = parentSnapshot.data();
    if (!allowAdditional && (data?.activeChildId || isQuestionnaire(data?.questionnaire))) throw new Error('Profile already exists.');
    if (!data?.activeChildId && isQuestionnaire(data?.questionnaire)) throw new Error('Prepare the existing profile first.');
    transaction.set(candidate, {
      displayName: name, questionnaire, schemaVersion: 1,
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    transaction.set(parent, { activeChildId: candidate.id, childProfileSchemaVersion: 1 }, { merge: true });
  });
  return candidate.id;
}

export async function createChildProfile(questionnaire: ChildQuestionnaire): Promise<string> {
  return createProfile(questionnaire, displayName(questionnaire), false);
}

export async function createNamedChildProfile(name: string): Promise<string> {
  const normalized = requireProfileName(name);
  const uid = signedInUid();
  // Preserve any unmigrated questionnaire before selecting a new, empty child.
  await migrateLegacyQuestionnaire();
  if (signedInUid() !== uid) throw new Error('Account changed.');
  return createProfile({}, normalized, true);
}

export async function renameChildProfile(childId: string, name: string): Promise<void> {
  const normalized = requireProfileName(name);
  const parent = userRef();
  const child = childRef(childId);
  await runTransaction(db, async transaction => {
    const [parentSnapshot, childSnapshot] = await Promise.all([transaction.get(parent), transaction.get(child)]);
    if (signedInUid() !== parent.id) throw new Error('Account changed.');
    if (parentSnapshot.data()?.activeChildId !== childId || !childSnapshot.exists() || !decodeChild(childSnapshot.id, childSnapshot.data())) {
      throw new Error('Active profile unavailable.');
    }
    transaction.update(child, { displayName: normalized, updatedAt: serverTimestamp() });
  });
}

export async function updateChildQuestionnaire(childId: string, questionnaire: ChildQuestionnaire): Promise<void> {
  const parent = userRef();
  const child = childRef(childId);
  await runTransaction(db, async transaction => {
    const [parentSnapshot, childSnapshot] = await Promise.all([transaction.get(parent), transaction.get(child)]);
    if (parentSnapshot.data()?.activeChildId !== childId || !childSnapshot.exists()) throw new Error('Active profile unavailable.');
    const existing = childSnapshot.data()?.questionnaire;
    transaction.update(child, {
      questionnaire: { ...(isQuestionnaire(existing) ? existing : {}), ...questionnaire },
      updatedAt: serverTimestamp(),
    });
  });
}

export async function changeActiveChild(childId: string): Promise<void> {
  const parent = userRef();
  const child = childRef(childId);
  await runTransaction(db, async transaction => {
    const snapshot = await transaction.get(child);
    if (!snapshot.exists() || !decodeChild(snapshot.id, snapshot.data())) throw new Error('Child profile unavailable.');
    transaction.set(parent, { activeChildId: childId, childProfileSchemaVersion: 1 }, { merge: true });
  });
}
