import { buildChatMessages, type ChatMessage } from './chatContext';

export const DEFAULT_CHAT_MODEL = 'gpt-4o-mini';

export class ChatRequestError extends Error {
  constructor(message: string, public readonly code: string) {
    super(message);
    this.name = 'ChatRequestError';
  }
}

export function getChatConfiguration() {
  // Expo requires literal process.env.EXPO_PUBLIC_* access for bundling.
  // Development only: move the key and request to an authenticated server before release.
  const apiKey = process.env.EXPO_PUBLIC_OPENAI_API_KEY?.trim();
  const model = process.env.EXPO_PUBLIC_OPENAI_MODEL?.trim() || DEFAULT_CHAT_MODEL;
  if (!apiKey) throw new ChatRequestError('The assistant is not configured yet. Please contact the app developer.', 'configuration');
  if (!['gpt-4o-mini', 'gpt-4o', 'gpt-5.6-terra'].includes(model)) {
    throw new ChatRequestError('The configured assistant model is not supported. Please contact the app developer.', 'configuration');
  }
  return { apiKey, model };
}

type RequestOptions = { signal?: AbortSignal; timeoutMs?: number };

export async function queryGPT(
  userMessage: string,
  userAnswers: unknown,
  history: ChatMessage[] = [],
  options: RequestOptions = {},
): Promise<string> {
  const { apiKey, model } = getChatConfiguration();
  const messages = buildChatMessages(userMessage, userAnswers, history);
  const controller = new AbortController();
  let timedOut = false;
  const cancel = () => controller.abort();
  options.signal?.addEventListener('abort', cancel);
  if (options.signal?.aborted) controller.abort();
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, options.timeoutMs ?? 45000);

  try {
    if (controller.signal.aborted) throw new ChatRequestError('Request cancelled.', 'cancelled');
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages,
        store: false,
        max_completion_tokens: model === 'gpt-5.6-terra' ? 3000 : 1000,
        ...(model === 'gpt-5.6-terra' ? { reasoning_effort: 'low' } : { temperature: 0.4 }),
      }),
    });
    // Do not expose raw API error bodies: they can contain request details.
    if (!response.ok) {
      if (response.status === 429) throw new ChatRequestError('The assistant has reached a usage limit. Please try again later.', 'rate_limit');
      if ([401, 403, 404].includes(response.status)) throw new ChatRequestError('The assistant is unavailable because of its configuration. Please contact the app developer.', 'configuration');
      throw new ChatRequestError('The assistant could not respond. Please try again.', 'service');
    }
    let json;
    try {
      json = await response.json();
    } catch {
      throw new ChatRequestError('The assistant returned an unreadable response. Please try again.', 'invalid_response');
    }
    const choice = json?.choices?.[0];
    if (choice?.finish_reason === 'length') {
      throw new ChatRequestError('The answer exceeded the response limit. Please try a shorter, more focused question.', 'incomplete');
    }
    if (choice?.finish_reason === 'content_filter') throw new ChatRequestError('The assistant could not answer that request. Try rephrasing your question.', 'filtered');
    const reply = choice?.message?.content || choice?.message?.refusal;
    if (choice?.finish_reason !== 'stop' || typeof reply !== 'string' || !reply.trim()) {
      throw new ChatRequestError('The assistant returned an empty or incomplete response. Please try again.', 'invalid_response');
    }
    return reply.trim();
  } catch (error) {
    if (timedOut) throw new ChatRequestError('The assistant took too long to respond. Please try again.', 'timeout');
    if (controller.signal.aborted) throw new ChatRequestError('Request cancelled.', 'cancelled');
    if (error instanceof ChatRequestError) throw error;
    throw new ChatRequestError('Unable to reach the assistant. Check your connection and try again.', 'network');
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', cancel);
  }
}
