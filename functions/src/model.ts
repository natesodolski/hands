import OpenAI from 'openai';
import type { ResponseCreateParamsNonStreaming } from 'openai/resources/responses/responses';
import { AssistantError, INSTRUCTIONS, SAFE_FAILURE } from './chat';
import { passageReply, type RetrievedPassage } from './documentText';

export type AIMode = 'live' | 'mock';
export type AIModel = 'gpt-6-luna' | 'gpt-4o';
export type AIConfig = { mode: AIMode; model: AIModel };

// Development-only fixture. It never incorporates the prompt, profile, or history.
export const DEVELOPMENT_MOCK_REPLY = 'Development mock reply: Try one small, comfortable activity together and notice what works. What would you like to explore next?';

export function readAIConfig(environment: NodeJS.ProcessEnv): AIConfig {
  const mode = environment.AI_MODE ?? 'live';
  const model = environment.OPENAI_MODEL ?? 'gpt-6-luna';
  if (mode !== 'live' && mode !== 'mock') {
    throw new AssistantError('internal', SAFE_FAILURE, 'invalid_ai_mode');
  }
  if (model !== 'gpt-6-luna' && model !== 'gpt-4o') {
    throw new AssistantError('internal', SAFE_FAILURE, 'invalid_openai_model');
  }
  return { mode, model };
}

export function isFunctionsEmulator(environment: NodeJS.ProcessEnv): boolean {
  // Firebase's Functions emulator sets K_REVISION="1" too, so it cannot identify production.
  // Cloud Run sets K_CONFIGURATION; Firebase's emulator runtime does not.
  if (environment.K_CONFIGURATION) return false;
  return environment.FUNCTIONS_EMULATOR === 'true' || Boolean(environment.FIREBASE_EMULATOR_HUB);
}

export function buildResponseRequest(model: AIModel, prompt: string): ResponseCreateParamsNonStreaming {
  const common = {
    model,
    instructions: INSTRUCTIONS,
    input: prompt,
    max_output_tokens: 1200,
    store: false,
  };
  return model === 'gpt-6-luna'
    ? { ...common, reasoning: { effort: 'low' } }
    : { ...common, temperature: 0.7 };
}

type GeneratorOptions = {
  environment: NodeJS.ProcessEnv;
  apiKey(): string | undefined;
  createClient?(apiKey: string): OpenAI;
};

export async function generateAssistantResponse(prompt: string, options: GeneratorOptions, passage?: RetrievedPassage | null): Promise<unknown> {
  const config = readAIConfig(options.environment);
  if (config.mode === 'mock') {
    if (!isFunctionsEmulator(options.environment)) {
      throw new AssistantError('internal', SAFE_FAILURE, 'mock_outside_emulator');
    }
    return { status: 'completed', outputText: passage === undefined ? DEVELOPMENT_MOCK_REPLY : passageReply(passage) };
  }

  // Current PDF consent covers local retrieval only. Never send it to a provider.
  if (passage !== undefined) throw new AssistantError('internal', SAFE_FAILURE, 'local_documents_require_mock');

  const secret = options.apiKey();
  if (!secret) throw new AssistantError('internal', 'The assistant is unavailable. Please retry later.', 'missing_secret');
  const client = options.createClient
    ? options.createClient(secret)
    : new OpenAI({ apiKey: secret, timeout: 40000, maxRetries: 0 });
  const response = await client.responses.create(buildResponseRequest(config.model, prompt));
  return { status: response.status, outputText: response.output_text };
}
