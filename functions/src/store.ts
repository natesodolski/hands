import type { Firestore } from 'firebase-admin/firestore';
import { AssistantError } from './chat';

export async function loadAssistantContext(database: Firestore, uid: string, childId: string, messageId: string) {
  if (!/^[^/]{1,128}$/.test(uid) || !/^[A-Za-z0-9_-]{1,128}$/.test(childId) ||
    !/^[A-Za-z0-9_-]{1,128}$/.test(messageId)) {
    throw new AssistantError('invalid-argument', 'Invalid message request.');
  }
  const userRef = database.doc(`users/${uid}`);
  const childRef = userRef.collection('children').doc(childId);
  const messageRef = childRef.collection('conversations').doc('default').collection('messages').doc(messageId);
  const [user, child, message] = await Promise.all([userRef.get(), childRef.get(), messageRef.get()]);
  if (user.get('activeChildId') !== childId || !child.exists || !message.exists ||
    !message.get('timestamp') || message.get('childId') !== childId) {
    throw new AssistantError('not-found', 'Message unavailable.');
  }
  const history = await messageRef.parent.orderBy('timestamp', 'desc').startAfter(message).limit(40).get();
  return {
    question: message.data(),
    questionnaire: child.get('questionnaire'),
    history: history.docs.map(record => record.data()).filter(data => data.childId === childId),
  };
}
