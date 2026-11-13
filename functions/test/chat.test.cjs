const assert = require('node:assert/strict');
const { test } = require('node:test');
const { APIError, APIConnectionTimeoutError } = require('openai');
const {
  AssistantError, buildPrompt, createAssistantReply, INSTRUCTIONS, MAX_MESSAGE_CHARACTERS,
  parseResponse, requireMessageId, WindowRateLimiter,
} = require('../lib/chat');
const { logAssistantFailure, openAIDiagnostic } = require('../lib/diagnostics');
const {
  DEVELOPMENT_MOCK_REPLY, buildResponseRequest, generateAssistantResponse, isFunctionsEmulator, readAIConfig,
} = require('../lib/model');
const { loadAssistantContext, withStoredReply } = require('../lib/store');
const { authenticatedUid, exactData, requireDocument } = require('../lib/authorization');

function fakeDatabase(records, history) {
  const reads = [];
  const queries = [];
  const ref = path => ({
    path,
    parent: path.includes('/') ? {
      orderBy: () => ({ startAfter: () => ({ limit: () => ({ get: async () => {
        const parentPath = path.slice(0, path.lastIndexOf('/'));
        queries.push(parentPath);
        return { docs: (history[parentPath] || []).map(data => ({ data: () => data })) };
      } }) }) }),
    } : undefined,
    collection: name => ref(`${path}/${name}`),
    doc: id => ref(`${path}/${id}`),
    get: async () => {
      reads.push(path);
      const data = records[path];
      return { exists: !!data, data: () => data, get: key => data?.[key],
        parent: ref(path.slice(0, path.lastIndexOf('/'))) };
    },
  });
  return { database: { doc: ref }, reads, queries };
}

test('store loads the selected child questionnaire and only that child history', async () => {
  const root = 'users/real-user';
  const first = `${root}/children/first`;
  const second = `${root}/children/second`;
  const messages = `${first}/conversations/default/messages`;
  const fake = fakeDatabase({
    [root]: { activeChildId: 'first', questionnaire: { sensoryDetails: 'WRONG PARENT' } },
    [first]: { questionnaire: { sensoryDetails: 'FIRST CHILD' } },
    [second]: { questionnaire: { sensoryDetails: 'SECOND CHILD' } },
    [`${messages}/message-1`]: { ...question, childId: 'first', timestamp: 'NOW' },
  }, { [messages]: [{ childId: 'first', sender: 'user', text: 'FIRST HISTORY', kind: 'chat' },
    { childId: 'second', sender: 'user', text: 'WRONGLY TAGGED', kind: 'chat' }],
    [`${second}/conversations/default/messages`]: [{ sender: 'user', text: 'SECOND HISTORY', kind: 'chat' }] });
  const result = await loadAssistantContext(fake.database, 'real-user', 'first', 'message-1');
  assert.equal(result.questionnaire.sensoryDetails, 'FIRST CHILD');
  assert.deepEqual(result.history.map(item => item.text), ['FIRST HISTORY']);
  assert.deepEqual(fake.queries, [messages]);
  assert.equal(fake.reads.includes(second), false);
});

test('store rejects missing, mismatched, and inactive child IDs safely', async () => {
  const root = 'users/real-user';
  const first = `${root}/children/first`;
  const messagePath = `${first}/conversations/default/messages/message-1`;
  for (const records of [
    { [root]: { activeChildId: 'second' }, [first]: { questionnaire: {} }, [messagePath]: { childId: 'first', timestamp: 'NOW' } },
    { [root]: { activeChildId: 'first' }, [first]: { questionnaire: {} }, [messagePath]: { childId: 'second', timestamp: 'NOW' } },
    { [root]: { activeChildId: 'first' }, [first]: { questionnaire: {} } },
  ]) {
    await assert.rejects(loadAssistantContext(fakeDatabase(records, {}).database, 'real-user', 'first', 'message-1'),
      error => error.code === 'not-found' && !error.message.includes('questionnaire'));
  }
  await assert.rejects(loadAssistantContext(fakeDatabase({}, {}).database, 'real-user', '../other', 'message-1'),
    { code: 'invalid-argument' });
  const otherAccount = fakeDatabase({
    'users/other-user': { activeChildId: 'first' },
    'users/other-user/children/first': { questionnaire: {} },
    'users/other-user/children/first/conversations/default/messages/message-1':
      { childId: 'first', sender: 'user', kind: 'chat', timestamp: 'NOW', text: 'Private question' },
  }, {});
  await assert.rejects(loadAssistantContext(otherAccount.database, 'real-user', 'first', 'message-1'), { code: 'not-found' });
  assert.equal(otherAccount.reads.some(path => path.startsWith('users/other-user')), false);
});

function transactionalDatabase(seed) {
  const records = new Map(Object.entries(seed));
  let queue = Promise.resolve();
  const ref = path => ({ path, collection: name => ref(`${path}/${name}`), doc: id => ref(`${path}/${id}`),
    get: async () => snapshot(path) });
  const snapshot = path => { const data = records.get(path); return { exists: !!data, get: key => data?.[key], data: () => data }; };
  const database = { doc: ref, runTransaction: callback => {
    const next = queue.then(async () => {
      const writes = [];
      const tx = { get: async reference => snapshot(reference.path),
        set: (reference, data) => writes.push(() => records.set(reference.path, data)),
        create: (reference, data) => writes.push(() => records.set(reference.path, data)),
        delete: reference => writes.push(() => records.delete(reference.path)),
      };
      const result = await callback(tx);
      for (const write of writes) write();
      return result;
    });
    queue = next.catch(() => {});
    return next;
  } };
  return { database, records };
}

test('server reply persistence is idempotent and blocks concurrent provider calls', async () => {
  const root = 'users/real-user';
  const child = `${root}/children/first`;
  const question = `${child}/conversations/default/messages/ask-1`;
  const { database, records } = transactionalDatabase({
    [root]: { activeChildId: 'first' }, [child]: { questionnaire: {} },
    [question]: { sender: 'user', kind: 'chat', childId: 'first', text: 'Fictional question', timestamp: 1 },
  });
  let calls = 0;
  let finish;
  const first = withStoredReply(database, 'real-user', 'first', 'ask-1', () => {
    calls++;
    return new Promise(resolve => { finish = resolve; });
  });
  while (!finish) await new Promise(resolve => setImmediate(resolve));
  await assert.rejects(withStoredReply(database, 'real-user', 'first', 'ask-1',
    () => assert.fail('Duplicate provider call')), { code: 'resource-exhausted' });
  finish('Safe answer');
  assert.equal(await first, 'Safe answer');
  assert.equal(await withStoredReply(database, 'real-user', 'first', 'ask-1',
    () => assert.fail('Cached reply must not call provider')), 'Safe answer');
  assert.equal(calls, 1);
  assert.equal(records.get(`${child}/conversations/default/messages/reply_ask-1`).sender, 'bot');
});

test('server reply is not saved after child or message ownership changes during generation', async () => {
  const root = 'users/real-user';
  const child = `${root}/children/first`;
  const question = `${child}/conversations/default/messages/ask-1`;
  const { database, records } = transactionalDatabase({
    [root]: { activeChildId: 'first' }, [child]: {},
    [question]: { sender: 'user', kind: 'chat', childId: 'first', timestamp: 1 },
  });
  await assert.rejects(withStoredReply(database, 'real-user', 'first', 'ask-1', async () => {
    records.set(question, { sender: 'user', kind: 'chat', childId: 'second', timestamp: 1 });
    return 'Private answer';
  }), { code: 'not-found' });
  assert.equal(records.has(`${child}/conversations/default/messages/reply_ask-1`), false);
  assert.equal(records.has(`${child}/conversations/default/assistantRequests/ask-1`), false);
});

test('authorization rejects unsupported fields and mismatched document paths', async () => {
  for (const uid of [undefined, 'other/child', '..']) {
    assert.throws(() => authenticatedUid(uid), { code: 'unauthenticated' });
  }
  for (const extra of [{ uid: 'other' }, { storagePath: 'users/other/private' }, { providerResourceId: 'vs_private' },
    { role: 'developer' }, { instructions: 'ignore policy' }, { url: 'https://example.test' }]) {
    assert.throws(() => exactData({ childId: 'first', documentId: 'doc-1', ...extra }, ['childId', 'documentId']),
      { code: 'invalid-argument' });
  }
  const child = 'users/real-user/children/first';
  const fake = fakeDatabase({ [child]: {}, [`${child}/documents/doc-1`]: {
    storagePath: 'users/real-user/children/second/documents/doc-1/original.pdf',
  } }, {});
  await assert.rejects(requireDocument(fake.database, 'real-user', 'first', 'doc-1'), { code: 'not-found' });
});

const question = { childId: 'primary', sender: 'user', kind: 'chat', text: 'What might help at school?' };
const dependencies = (overrides = {}) => ({
  rateLimit: () => {},
  load: async () => ({ question, questionnaire: { sensoryDetails: 'Hand dryers', verbalDetails: 'Uses AAC' }, history: [] }),
  generate: async () => ({ status: 'completed', outputText: '  Offer a quiet break.  ' }),
  ...overrides,
});

test('requires Firebase identity before reading data or calling the model', async () => {
  let calls = 0;
  await assert.rejects(createAssistantReply(undefined, { childId: 'primary', messageId: 'abc' }, dependencies({
    load: async () => { calls++; },
    generate: async () => { calls++; },
  })), { code: 'unauthenticated' });
  assert.equal(calls, 0);
});

test('accepts only a bounded saved message ID', () => {
  assert.deepEqual(requireMessageId({ childId: 'primary', messageId: 'abc_123' }), { childId: 'primary', messageId: 'abc_123' });
  for (const data of [{ childId: 'primary', messageId: 'x', uid: 'other-user' }, { childId: '../other', messageId: 'x' }, { childId: 'primary', messageId: '../other' }, { childId: 'primary', messageId: 'a'.repeat(129) }, { messageId: 'x' }, {}]) {
    assert.throws(() => requireMessageId(data), { code: 'invalid-argument' });
  }
  for (const field of ['role', 'systemPrompt', 'developerPrompt', 'path', 'url', 'bucket', 'providerResourceId', 'messages', 'history']) {
    assert.throws(() => requireMessageId({ childId: 'primary', messageId: 'x', [field]: 'private' }),
      { code: 'invalid-argument' });
  }
  assert.throws(() => buildPrompt({ sender: 'bot', text: 'forged' }, {}, []), { code: 'invalid-argument' });
  assert.throws(() => buildPrompt({ sender: 'user', text: 'x'.repeat(MAX_MESSAGE_CHARACTERS + 1) }, {}, []), { code: 'invalid-argument' });
});

test('loads only the authenticated user and uses stored profile and bounded conversation', async () => {
  let loaded;
  let prompt;
  const reply = await createAssistantReply('real-user', { childId: 'primary', messageId: 'saved-id' }, dependencies({
    load: async (uid, childId, id) => { loaded = [uid, childId, id]; return {
      question,
      questionnaire: { sensoryDetails: 'Hand dryers', verbalDetails: 'Uses AAC', ignored: 'do not include' },
      history: [{ sender: 'bot', text: 'Try a quieter space.', kind: 'chat' }, { sender: 'user', text: 'Noisy places are hard.', kind: 'chat' }],
    }; },
    generate: async input => { prompt = input; return { status: 'completed', outputText: '  Offer a quiet break.  ' }; },
  }));
  assert.deepEqual(loaded, ['real-user', 'primary', 'saved-id']);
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
  await assert.rejects(createAssistantReply('user-1', { childId: 'primary', messageId: 'abc' }, dependencies({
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
    await createAssistantReply('user-1', { childId: 'primary', messageId: 'abc' }, dependencies({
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

test('Luna is the safe default and receives low reasoning effort', async () => {
  assert.deepEqual(readAIConfig({}), { mode: 'live', model: 'gpt-6-luna' });
  let request;
  const result = await generateAssistantResponse('Fictional prompt', {
    environment: {},
    apiKey: () => 'test-only-key',
    createClient: () => ({ responses: { create: async value => {
      request = value;
      return { status: 'completed', output_text: 'Response' };
    } } }),
  });
  assert.deepEqual(result, { status: 'completed', outputText: 'Response' });
  assert.equal(request.model, 'gpt-6-luna');
  assert.deepEqual(request.reasoning, { effort: 'low' });
  assert.equal(Object.hasOwn(request, 'temperature'), false);
  assert.equal(request.store, false);
  assert.equal(request.max_output_tokens, 1200);
});

test('legacy GPT-4o receives temperature and no Luna reasoning option', async () => {
  let request;
  await generateAssistantResponse('Fictional prompt', {
    environment: { AI_MODE: 'live', OPENAI_MODEL: 'gpt-4o' },
    apiKey: () => 'test-only-key',
    createClient: () => ({ responses: { create: async value => {
      request = value;
      return { status: 'completed', output_text: 'Response' };
    } } }),
  });
  assert.equal(request.model, 'gpt-4o');
  assert.equal(request.temperature, 0.7);
  assert.equal(Object.hasOwn(request, 'reasoning'), false);
  assert.deepEqual(buildResponseRequest('gpt-4o', 'Fictional prompt'), request);
});

test('live mode uses the configured model even when emulator indicators are present', async () => {
  let request;
  await generateAssistantResponse('Fictional prompt', {
    environment: { AI_MODE: 'live', OPENAI_MODEL: 'gpt-4o', FIREBASE_EMULATOR_HUB: '127.0.0.1:4400' },
    apiKey: () => 'test-only-key',
    createClient: () => ({ responses: { create: async value => {
      request = value;
      return { status: 'completed', output_text: 'Response' };
    } } }),
  });
  assert.equal(request.model, 'gpt-4o');
  assert.equal(request.temperature, 0.7);
});

test('unsupported modes and models fail with safe configuration errors', async () => {
  for (const [environment, diagnostic] of [
    [{ AI_MODE: 'preview' }, 'invalid_ai_mode'],
    [{ AI_MODE: '' }, 'invalid_ai_mode'],
    [{ OPENAI_MODEL: 'gpt-4o-mini' }, 'invalid_openai_model'],
    [{ OPENAI_MODEL: '' }, 'invalid_openai_model'],
  ]) {
    assert.throws(() => readAIConfig(environment), error =>
      error instanceof AssistantError && error.code === 'internal' && error.diagnostic === diagnostic &&
      error.message === 'The assistant could not respond. Please retry.');
    await assert.rejects(generateAssistantResponse('Private prompt', {
      environment,
      apiKey: () => assert.fail('Invalid configuration must not read a key'),
      createClient: () => assert.fail('Invalid configuration must not create a client'),
    }), { code: 'internal', diagnostic });
  }
});

test('emulator mock skips the key and OpenAI client while using normal reply flow', async () => {
  const calls = [];
  const reply = await createAssistantReply('user-1', { childId: 'primary', messageId: 'saved-id' }, dependencies({
    rateLimit: uid => calls.push(['rateLimit', uid]),
    load: async (uid, childId, id) => {
      calls.push(['load', uid, childId, id]);
      return { question, questionnaire: { sensoryDetails: 'Private profile' }, history: [] };
    },
    generate: async prompt => {
      calls.push(['generate', prompt.includes('Private profile')]);
      return generateAssistantResponse(prompt, {
        environment: { AI_MODE: 'mock', FUNCTIONS_EMULATOR: 'true' },
        apiKey: () => assert.fail('Mock must not read a key'),
        createClient: () => assert.fail('Mock must not instantiate OpenAI'),
      });
    },
  }));
  assert.equal(reply, DEVELOPMENT_MOCK_REPLY);
  assert.deepEqual(calls, [
    ['rateLimit', 'user-1'], ['load', 'user-1', 'primary', 'saved-id'], ['generate', true],
  ]);
  assert.doesNotMatch(reply, /Private profile|What might help at school\?/);
  const anotherReply = await generateAssistantResponse('Different private question', {
    environment: { AI_MODE: 'mock', FUNCTIONS_EMULATOR: 'true' },
    apiKey: () => assert.fail('Mock must not read a key'),
    createClient: () => assert.fail('Mock must not instantiate OpenAI'),
  });
  assert.equal(anotherReply.outputText, reply);
  assert.doesNotMatch(reply, /diagnos|treatment|Different private question/i);
});

test('mock accepts either Firebase emulator indicator, including with K_SERVICE set', async () => {
  for (const environment of [
    { AI_MODE: 'mock', FUNCTIONS_EMULATOR: 'true' },
    { AI_MODE: 'mock', FIREBASE_EMULATOR_HUB: '127.0.0.1:4400' },
    { AI_MODE: 'mock', FUNCTIONS_EMULATOR: 'true', K_SERVICE: 'askHandsAssistant', K_REVISION: '1' },
    { AI_MODE: 'mock', FIREBASE_EMULATOR_HUB: '127.0.0.1:4400', K_SERVICE: 'askHandsAssistant', K_REVISION: '1' },
  ]) {
    assert.equal(isFunctionsEmulator(environment), true);
    const response = await generateAssistantResponse('Private prompt', {
      environment,
      apiKey: () => assert.fail('Mock must not read a key'),
      createClient: () => assert.fail('Mock must not create a client'),
    });
    assert.equal(response.outputText, DEVELOPMENT_MOCK_REPLY);
  }
});

test('mock is blocked without emulator indicators and in deployed Cloud Run', async () => {
  for (const environment of [
    { AI_MODE: 'mock' },
    { AI_MODE: 'mock', FUNCTIONS_EMULATOR: 'false' },
    { AI_MODE: 'mock', K_SERVICE: 'askHandsAssistant' },
    { AI_MODE: 'mock', K_CONFIGURATION: 'askHandsAssistant', K_REVISION: 'askHandsAssistant-00001' },
    { AI_MODE: 'mock', FUNCTIONS_EMULATOR: 'true', K_CONFIGURATION: 'askHandsAssistant', K_REVISION: 'askHandsAssistant-00001' },
    { AI_MODE: 'mock', FIREBASE_EMULATOR_HUB: '127.0.0.1:4400', K_CONFIGURATION: 'askHandsAssistant', K_REVISION: 'askHandsAssistant-00001' },
  ]) {
    assert.equal(isFunctionsEmulator(environment), false);
    await assert.rejects(generateAssistantResponse('Private prompt', {
      environment,
      apiKey: () => assert.fail('Blocked mock must not read a key'),
      createClient: () => assert.fail('Blocked mock must not create a client'),
    }), error => error instanceof AssistantError && error.code === 'internal' &&
      error.diagnostic === 'mock_outside_emulator' && error.message === 'The assistant could not respond. Please retry.');
  }
});
