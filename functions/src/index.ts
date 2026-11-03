import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { defineSecret } from 'firebase-functions/params';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { AssistantError, createAssistantReply, WindowRateLimiter } from './chat';
import { logAssistantFailure } from './diagnostics';
import { generateAssistantResponse, isFunctionsEmulator } from './model';

initializeApp();

const openaiKey = defineSecret('OPENAI_API_KEY');
const limiter = new WindowRateLimiter();

export const askHandsAssistant = onCall(
  { region: 'us-central1', secrets: [openaiKey], timeoutSeconds: 60, memory: '256MiB', maxInstances: 1 },
  async request => {
    try {
      const reply = await createAssistantReply(request.auth?.uid, request.data, {
        rateLimit: uid => limiter.consume(uid),
        load: async (uid, messageId) => {
          const database = getFirestore();
          const userRef = database.doc(`users/${uid}`);
          const messageRef = userRef.collection('conversations').doc('default').collection('messages').doc(messageId);
          const message = await messageRef.get();
          if (!message.exists || !message.get('timestamp')) throw new AssistantError('not-found', 'Message unavailable.');
          const [user, history] = await Promise.all([
            userRef.get(),
            messageRef.parent.orderBy('timestamp', 'desc').startAfter(message).limit(40).get(),
          ]);
          return {
            question: message.data(),
            questionnaire: user.get('questionnaire'),
            history: history.docs.map(doc => doc.data()),
          };
        },
        generate: prompt => generateAssistantResponse(prompt, {
          environment: process.env,
          apiKey: () => openaiKey.value(),
        }),
      });
      return { reply };
    } catch (error) {
      if (error instanceof AssistantError) {
        logAssistantFailure(error, isFunctionsEmulator(process.env), console.error);
        throw new HttpsError(error.code, error.message);
      }
      console.error('askHandsAssistant failed: unexpected');
      throw new HttpsError('internal', 'The assistant could not respond. Please retry.');
    }
  },
);
