import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { defineSecret } from 'firebase-functions/params';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { randomUUID } from 'node:crypto';
import { AssistantError, createAssistantReply, parseResponse, WindowRateLimiter } from './chat';
import { logAssistantFailure } from './diagnostics';
import { generateAssistantResponse, isFunctionsEmulator } from './model';
import { loadAssistantContext, retrieveDocumentPassage, withStoredReply } from './store';
export { reserveDocument, heartbeatDocumentUpload, reconcileDocuments, documentUploadPolicy, finalizeDocument, cancelDocument, deleteDocument, onDocumentStored } from './documents';

initializeApp();

const openaiKey = defineSecret('OPENAI_API_KEY');
// Process-local development throttle; it resets on restart and is not a durable production quota.
const limiter = new WindowRateLimiter();

export const askHandsAssistant = onCall(
  { region: 'us-central1', secrets: isFunctionsEmulator(process.env) ? [] : [openaiKey], timeoutSeconds: 60, memory: '256MiB', maxInstances: 1 },
  async request => {
    const context = { correlationId: randomUUID(), startedAt: Date.now() };
    try {
      const reply = await createAssistantReply(request.auth?.uid, request.data, {
        rateLimit: uid => limiter.consume(uid),
        load: (uid, childId, messageId) => loadAssistantContext(getFirestore(), uid, childId, messageId),
        retrieve: (uid, childId, question) => retrieveDocumentPassage(getFirestore(), uid, childId, question),
        generate: async (prompt, uid, childId, messageId, passage) => ({
          status: 'completed',
          outputText: await withStoredReply(getFirestore(), uid, childId, messageId, async () =>
            parseResponse(await generateAssistantResponse(prompt, {
              environment: process.env,
              apiKey: () => openaiKey.value(),
            }, passage)), passage),
        }),
      });
      return { reply };
    } catch (error) {
      if (error instanceof AssistantError) {
        logAssistantFailure(error, isFunctionsEmulator(process.env), console.error,
          { correlationId: context.correlationId, durationMs: Date.now() - context.startedAt });
        throw new HttpsError(error.code, error.message);
      }
      console.error('askHandsAssistant failed: unexpected',
        { correlationId: context.correlationId, durationMs: Date.now() - context.startedAt });
      throw new HttpsError('internal', 'The assistant could not respond. Please retry.');
    }
  },
);
