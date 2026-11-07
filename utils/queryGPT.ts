import { getApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions';
import { firebaseEmulatorHost, useFirebaseEmulators } from '../firebase/emulators';

export class ChatRequestError extends Error {
  constructor(message: string, public readonly code: string) {
    super(message);
    this.name = 'ChatRequestError';
  }
}

type RequestOptions = { signal?: AbortSignal; timeoutMs?: number };
type ChatReply = { reply: string };

let emulatorConnected = false;

export async function queryGPT(childId: string, messageId: string, options: RequestOptions = {}): Promise<string> {
  if (!getAuth().currentUser) {
    throw new ChatRequestError('Please sign in again to use the assistant.', 'authentication');
  }
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(childId) || !/^[A-Za-z0-9_-]{1,128}$/.test(messageId)) {
    throw new ChatRequestError('The message could not be sent. Please try again.', 'validation');
  }
  if (options.signal?.aborted) throw new ChatRequestError('Request cancelled.', 'cancelled');

  const functions = getFunctions(getApp(), 'us-central1');
  if (useFirebaseEmulators && !emulatorConnected) {
    connectFunctionsEmulator(functions, firebaseEmulatorHost, 5001);
    emulatorConnected = true;
  }
  const call = httpsCallable<{ childId: string; messageId: string }, ChatReply>(functions, 'askHandsAssistant', {
    timeout: options.timeoutMs ?? 50000,
  });
  let abort: (() => void) | undefined;
  const cancelled = new Promise<never>((_resolve, reject) => {
    abort = () => reject(new ChatRequestError('Request cancelled.', 'cancelled'));
    options.signal?.addEventListener('abort', abort, { once: true });
  });

  try {
    const result = await Promise.race([call({ childId, messageId }), cancelled]);
    const reply = result.data?.reply;
    if (typeof reply !== 'string' || !reply.trim()) {
      throw new ChatRequestError('The assistant could not respond. Please try again.', 'invalid_response');
    }
    return reply.trim();
  } catch (error) {
    if (error instanceof ChatRequestError) throw error;
    const code = typeof error === 'object' && error && 'code' in error ? String(error.code) : '';
    if (code === 'functions/unauthenticated') throw new ChatRequestError('Please sign in again to use the assistant.', 'authentication');
    if (code === 'functions/invalid-argument' || code === 'functions/not-found') throw new ChatRequestError('The message could not be sent. Please try again.', 'validation');
    if (code === 'functions/resource-exhausted') throw new ChatRequestError('Please wait a little before sending another message.', 'rate_limit');
    if (code === 'functions/deadline-exceeded') throw new ChatRequestError('The assistant took too long to respond. Please retry.', 'timeout');
    if (code === 'functions/unavailable') throw new ChatRequestError('Unable to reach the assistant. Check your connection and retry.', 'network');
    throw new ChatRequestError('The assistant could not respond. Please retry.', 'service');
  } finally {
    if (abort) options.signal?.removeEventListener('abort', abort);
  }
}
