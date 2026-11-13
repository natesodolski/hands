import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import { randomUUID } from 'node:crypto';
import { AssistantError } from './chat';
import { childReference, validId } from './authorization';

export async function loadAssistantContext(database: Firestore, uid: string, childId: string, messageId: string) {
  if (!/^[^/\\]{1,128}$/.test(uid) || uid === '.' || uid === '..' || !validId(childId) || !validId(messageId)) {
    throw new AssistantError('invalid-argument', 'Invalid message request.');
  }
  const userRef = database.doc(`users/${uid}`);
  const childRef = childReference(database, uid, childId);
  const messageRef = childRef.collection('conversations').doc('default').collection('messages').doc(messageId);
  const [user, child, message] = await Promise.all([userRef.get(), childRef.get(), messageRef.get()]);
  if (user.get('activeChildId') !== childId || !child.exists || !message.exists ||
    !message.get('timestamp') || message.get('childId') !== childId || message.get('sender') !== 'user' ||
    message.get('kind') !== 'chat') {
    throw new AssistantError('not-found', 'Message unavailable.');
  }
  const history = await messageRef.parent.orderBy('timestamp', 'desc').startAfter(message).limit(40).get();
  return {
    question: message.data(),
    questionnaire: child.get('questionnaire'),
    history: history.docs.map(record => record.data()).filter(data => data.childId === childId),
  };
}

// A Firestore claim and deterministic reply ID prevent ordinary retries and concurrent
// callable invocations from generating or saving the same answer twice.
export async function withStoredReply(database: Firestore, uid: string, childId: string, messageId: string,
  produce: () => Promise<string>): Promise<string> {
  const child = childReference(database, uid, childId);
  const conversation = child.collection('conversations').doc('default');
  const question = conversation.collection('messages').doc(messageId);
  const answer = conversation.collection('messages').doc(`reply_${messageId}`);
  const claim = conversation.collection('assistantRequests').doc(messageId);
  const nonce = randomUUID();
  const cachedReply = (existing: FirebaseFirestore.DocumentSnapshot, state: FirebaseFirestore.DocumentSnapshot) => {
    if (!existing.exists) return undefined;
    if (state.get('status') !== 'completed' || existing.get('requestNonce') !== state.get('nonce') ||
        existing.get('serverVersion') !== 1 || existing.get('sender') !== 'bot' ||
        existing.get('childId') !== childId || existing.get('inReplyTo') !== messageId ||
        typeof existing.get('text') !== 'string') throw new AssistantError('not-found', 'Message unavailable.');
    return existing.get('text') as string;
  };
  const initial = await database.runTransaction(async tx => {
    const [existing, state] = await Promise.all([tx.get(answer), tx.get(claim)]);
    const saved = cachedReply(existing, state);
    if (saved) return { reply: saved };
    if (state.exists && state.get('expiresAt') > Date.now())
      throw new AssistantError('resource-exhausted', 'This answer is already in progress. Please retry shortly.');
    tx.set(claim, { nonce, expiresAt: Date.now() + 120000, status: 'processing' });
    return {};
  });
  if (initial.reply) return initial.reply;
  try {
    const reply = await produce();
    return await database.runTransaction(async tx => {
      const [user, childSnap, questionSnap, existing, state] = await Promise.all([
        tx.get(database.doc(`users/${uid}`)), tx.get(child), tx.get(question), tx.get(answer), tx.get(claim),
      ]);
      const saved = cachedReply(existing, state);
      if (saved) return saved;
      if (!state.exists || state.get('nonce') !== nonce || !childSnap.exists || user.get('activeChildId') !== childId ||
          !questionSnap.exists || questionSnap.get('childId') !== childId || questionSnap.get('sender') !== 'user' ||
          questionSnap.get('kind') !== 'chat' || !questionSnap.get('timestamp')) {
        throw new AssistantError('not-found', 'Message unavailable.');
      }
      tx.create(answer, { childId, sender: 'bot', kind: 'chat', text: reply,
        createdAt: Date.now(), timestamp: FieldValue.serverTimestamp(), inReplyTo: messageId,
        serverVersion: 1, requestNonce: nonce });
      tx.set(claim, { nonce, status: 'completed', expiresAt: 0 });
      return reply;
    });
  } catch (error) {
    await database.runTransaction(async tx => {
      const state = await tx.get(claim);
      if (state.exists && state.get('nonce') === nonce) tx.delete(claim);
    });
    throw error;
  }
}
