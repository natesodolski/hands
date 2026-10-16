const assert = require('node:assert/strict');
const { test } = require('node:test');
const { APIError, APIConnectionTimeoutError } = require('openai');
const {
  AssistantError, buildPrompt, createAssistantReply, INSTRUCTIONS, MAX_MESSAGE_CHARACTERS,
  parseResponse, requireMessageId, WindowRateLimiter,
} = require('../lib/chat');
const { logAssistantFailure, openAIDiagnostic } = require('../lib/diagnostics');

const question = { sender: 'user', kind: 'chat', text: 'What might help at school?' };
const dependencies = (overrides = {}) => ({
  rateLimit: () => {},
  load: async () => ({ question, questionnaire: { sensoryDetails: 'Hand dryers', verbalDetails: 'Uses AAC' }, history: [] }),
  generate: async () => ({ status: 'completed', outputText: '  Offer a quiet break.  ' }),
  ...overrides,
});

test('requires Firebase identity before reading data or calling the model', async () => {
  let calls = 0;
  await assert.rejects(createAssistantReply(undefined, { messageId: 'abc' }, dependencies({
    load: async () => { calls++; },
    generate: async () => { calls++; },
  })), { code: 'unauthenticated' });
  assert.equal(calls, 0);
});

test('accepts only a bounded saved message ID', () => {
  assert.equal(requireMessageId({ messageId: 'abc_123' }), 'abc_123');
  for (const data of [{ messageId: 'x', uid: 'other-user' }, { messageId: '../other' }, { messageId: 'a'.repeat(129) }, {}]) {
    assert.throws(() => requireMessageId(data), { code: 'invalid-argument' });
  }
  assert.throws(() => buildPrompt({ sender: 'bot', text: 'forged' }, {}, []), { code: 'invalid-argument' });
  assert.throws(() => buildPrompt({ sender: 'user', text: 'x'.repeat(MAX_MESSAGE_CHARACTERS + 1) }, {}, []), { code: 'invalid-argument' });
});

test('loads only the authenticated user and uses stored profile and bounded conversation', async () => {
  let loaded;
  let prompt;
  const reply = await createAssistantReply('real-user', { messageId: 'saved-id' }, dependencies({
    load: async (uid, id) => { loaded = [uid, id]; return {
      question,
      questionnaire: { sensoryDetails: 'Hand dryers', verbalDetails: 'Uses AAC', ignored: 'do not include' },
      history: [{ sender: 'bot', text: 'Try a quieter space.', kind: 'chat' }, { sender: 'user', text: 'Noisy places are hard.', kind: 'chat' }],
    }; },
    generate: async input => { prompt = input; return { status: 'completed', outputText: '  Offer a quiet break.  ' }; },
  }));
  assert.deepEqual(loaded, ['real-user', 'saved-id']);
  assert.equal(reply, 'Offer a quiet break.');
  assert.match(prompt, /Hand dryers/);
  assert.match(prompt, /Uses AAC/);
  assert.match(prompt, /Noisy places are hard/);
  assert.doesNotMatch(prompt, /do not include/);
  assert.match(INSTRUCTIONS, /not diagnose/i);
});

test('rejects incomplete and empty model output without exposing details', () => {
  assert.equal(parseResponse({ status: 'completed', outputText: 'Helpful.' }), 'Helpful.');
  for (const value of [{ status: 'incomplete', outputText: 'Partial' }, { status: 'completed', outputText: '' }, null]) {
    assert.throws(() => parseResponse(value), error => error.code === 'internal' && !error.message.includes('Partial'));
  }
});

test('legacy UI notices are excluded from model history', () => {
  const prompt = buildPrompt(question, { verbal: 'Uses gestures' }, [
    { sender: 'bot', text: 'Something went wrong. Please try again.' },
    { sender: 'user', kind: 'chat', text: 'A loud room was hard.' },
  ]);
  assert.match(prompt, /Uses gestures/);
  assert.match(prompt, /A loud room was hard/);
  assert.doesNotMatch(prompt, /Something went wrong/);
});

test('upstream failures become generic errors', async () => {
  const raw = 'secret upstream detail';
  await assert.rejects(createAssistantReply('user-1', { messageId: 'abc' }, dependencies({
    generate: async () => { throw new Error(raw); },
  })), error => error instanceof AssistantError && error.code === 'internal' && !error.message.includes(raw));
});

test('emulator logs only bounded OpenAI API diagnostics while the client error stays generic', async () => {
  const secret = 'fake-test-token';
  const privateText = 'Questionnaire and conversation contents';
  const apiError = new APIError(429, {
    code: 'insufficient_quota',
    type: 'billing_error',
    message: `Denied for ${privateText} with ${secret}`,
    authorization: `Bearer ${secret}`,
  }, undefined, new Headers({ 'x-request-id': 'req_123', authorization: `Bearer ${secret}` }));
  let wrapped;
  try {
    await createAssistantReply('user-1', { messageId: 'abc' }, dependencies({
      generate: async () => { throw apiError; },
    }));
  } catch (error) {
    wrapped = error;
  }
  assert.ok(wrapped instanceof AssistantError);
  assert.equal(wrapped.code, 'internal');
  assert.equal(wrapped.diagnostic, 'dependency_failure');
  assert.equal(wrapped.cause, apiError);
  assert.equal(wrapped.message, 'The assistant could not respond. Please retry.');

  const calls = [];
  logAssistantFailure(wrapped, true, (...args) => calls.push(args));
  assert.deepEqual(calls, [[
    'askHandsAssistant OpenAI API failure',
    { message: 'OpenAI quota exceeded.', status: 429, code: 'insufficient_quota', type: 'billing_error', requestId: 'req_123' },
  ]]);
  const logged = JSON.stringify(calls);
  assert.doesNotMatch(logged, /fake-test-token|Bearer|Questionnaire|conversation contents|authorization|prompt|headers/i);
});

test('production and unrelated failures keep the existing generic log', () => {
  const apiError = new APIError(401, { code: 'invalid_api_key', type: 'invalid_request_error', message: 'private key detail' }, undefined, new Headers());
  const wrapped = new AssistantError('internal', 'The assistant could not respond. Please retry.', 'dependency_failure', apiError);
  const calls = [];
  logAssistantFailure(wrapped, false, (...args) => calls.push(args));
  logAssistantFailure(new AssistantError('internal', 'Failed', 'dependency_failure', new Error('private profile')), true,
    (...args) => calls.push(args));
  logAssistantFailure(new AssistantError('not-found', 'Message unavailable.'), true, (...args) => calls.push(args));
  assert.deepEqual(calls, [
    ['askHandsAssistant failed: dependency_failure'],
    ['askHandsAssistant failed: dependency_failure'],
  ]);
  assert.equal(openAIDiagnostic(new Error('private profile')), undefined);
});

test('OpenAI diagnostics omit unsafe identifiers and raw messages', () => {
  const apiError = new APIError(400, {
    code: 'bad code containing private data', type: 'invalid_request_error', message: 'Prompt text was echoed',
  }, undefined, new Headers({ 'x-request-id': 'request id with private data' }));
  assert.deepEqual(openAIDiagnostic(apiError), {
    message: 'OpenAI rejected the request.', status: 400, type: 'invalid_request_error',
  });
  assert.deepEqual(openAIDiagnostic(new APIConnectionTimeoutError()), { message: 'OpenAI request timed out.' });
});

test('basic per-user limiter blocks bursts independently', () => {
  const limiter = new WindowRateLimiter(2, 1000);
  limiter.consume('first', 1000);
  limiter.consume('first', 1001);
  limiter.consume('second', 1002);
  assert.throws(() => limiter.consume('first', 1003), { code: 'resource-exhausted' });
  limiter.consume('first', 2002);
});
