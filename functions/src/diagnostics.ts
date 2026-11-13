import { APIError, APIConnectionError, APIConnectionTimeoutError } from 'openai';
import { AssistantError } from './chat';

type Diagnostic = {
  status?: number;
  code?: string;
  type?: string;
  message: string;
  requestId?: string;
};

// APIError.message can contain the response body, which may echo request content
// or credentials. Use fixed messages so log output cannot include that text.
function safeMessage(error: APIError): string {
  if (error instanceof APIConnectionTimeoutError) return 'OpenAI request timed out.';
  if (error instanceof APIConnectionError) return 'OpenAI connection failed.';
  switch (error.code) {
    case 'invalid_api_key': return 'OpenAI API key is invalid.';
    case 'insufficient_quota': return 'OpenAI quota exceeded.';
    case 'model_not_found': return 'OpenAI model is unavailable.';
    case 'rate_limit_exceeded': return 'OpenAI rate limit exceeded.';
    case 'context_length_exceeded': return 'OpenAI context length exceeded.';
    case 'unsupported_parameter': return 'OpenAI parameter is unsupported.';
  }
  switch (error.status) {
    case 400: return 'OpenAI rejected the request.';
    case 401: return 'OpenAI authentication failed.';
    case 403: return 'OpenAI access denied.';
    case 404: return 'OpenAI resource was not found.';
    case 429: return 'OpenAI rate limit or quota exceeded.';
    default: return 'OpenAI API request failed.';
  }
}

function safeIdentifier(value: unknown): string | undefined {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value) ? value : undefined;
}

export function openAIDiagnostic(error: unknown): Diagnostic | undefined {
  if (!(error instanceof APIError)) return undefined;
  const diagnostic: Diagnostic = { message: safeMessage(error) };
  if (typeof error.status === 'number' && Number.isInteger(error.status) && error.status >= 100 && error.status <= 599) {
    diagnostic.status = error.status;
  }
  const code = safeIdentifier(error.code);
  const type = safeIdentifier(error.type);
  const requestId = safeIdentifier(error.requestID);
  if (code) diagnostic.code = code;
  if (type) diagnostic.type = type;
  if (requestId) diagnostic.requestId = requestId;
  return diagnostic;
}

export function logAssistantFailure(error: AssistantError, emulator: boolean, emit: (...args: unknown[]) => void,
  context?: { correlationId: string; durationMs: number }): void {
  if (error.code !== 'internal') return;
  const diagnostic = emulator ? openAIDiagnostic(error.cause) : undefined;
  if (diagnostic) {
    emit('askHandsAssistant OpenAI API failure', context ? { ...diagnostic, ...context } : diagnostic);
  } else {
    if (context) emit(`askHandsAssistant failed: ${error.diagnostic || 'internal'}`, context);
    else emit(`askHandsAssistant failed: ${error.diagnostic || 'internal'}`);
  }
}
