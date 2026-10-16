import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { defineSecret } from 'firebase-functions/params';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import OpenAI from 'openai';
import { AssistantError, createAssistantReply, INSTRUCTIONS, WindowRateLimiter } from './chat';
import { logAssistantFailure } from './diagnostics';

initializeApp();

const openaiKey = defineSecret('OPENAI_API_KEY');
const CHAT_MODEL = 'gpt-6-luna';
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
        generate: async prompt => {
          const secret = openaiKey.value();
          if (!secret) throw new AssistantError('internal', 'The assistant is unavailable. Please retry later.', 'missing_secret');
          const client = new OpenAI({ apiKey: secret, timeout: 40000, maxRetries: 0 });
          const response = await client.responses.create({
            model: CHAT_MODEL,
            reasoning: { effort: 'low' },
            instructions: INSTRUCTIONS,
            input: prompt,
            max_output_tokens: 1200,
            store: false,
          });
          return { status: response.status, outputText: response.output_text };
        },
      });
      return { reply };
    } catch (error) {
      if (error instanceof AssistantError) {
        logAssistantFailure(error, process.env.FUNCTIONS_EMULATOR === 'true', console.error);
        throw new HttpsError(error.code, error.message);
      }
      console.error('askHandsAssistant failed: unexpected');
      throw new HttpsError('internal', 'The assistant could not respond. Please retry.');
    }
  },
);
