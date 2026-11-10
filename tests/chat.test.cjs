const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const {
  mergeMessages, isConversationMessage,
} = require('../.test-build/chatContext');
const { runChatTurn } = require('../.test-build/chatTurn');

function loadQueryGPT(services) {
  const file = path.resolve(process.cwd(), 'utils/queryGPT.ts');
  const source = fs.readFileSync(file, 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mocks = {
    'firebase/app': { getApp: () => ({}) },
    'firebase/auth': { getAuth: () => ({ currentUser: services.user }) },
    'firebase/functions': {
      getFunctions: () => ({}),
      connectFunctionsEmulator: () => {},
      httpsCallable: (_functions, name) => {
        services.onCallable?.(name);
        return async data => services.call(data);
      },
    },
    '../firebase/emulators': { useFirebaseEmulators: false, firebaseEmulatorHost: 'localhost' },
    '../firebase/documentFunctions': { localFunctions: () => ({}) },
  };
  const instance = new Module(file, module);
  instance.filename = file;
  instance.paths = Module._nodeModulePaths(path.dirname(file));
  const previous = Module._load;
  Module._load = function(request, parent, isMain) {
    if (Object.hasOwn(mocks, request)) return mocks[request];
    return previous.call(this, request, parent, isMain);
  };
  try {
    instance._compile(compiled, file);
    return instance.exports;
  } finally {
    Module._load = previous;
  }
}

function message(id, sender, text, createdAt = Number(id) || 0) {
  return { id: String(id), sender, text, createdAt, kind: 'chat' };
}
function makeTurn() {
  return { user: message('1', 'user', 'What could help?'), assistantId: '2' };
}
function dependencies(overrides = {}) {
  return { save: async () => {}, reply: async () => 'Try a quieter space.', onChange: () => {}, signal: new AbortController().signal, ...overrides };
}

test('UI notices and legacy errors are excluded, but real messages with similar text survive', () => {
  const oldError = { ...message(1, 'bot', 'Something went wrong. Please try again.'), kind: undefined };
  const greeting = { ...message(2, 'bot', 'Welcome back! I remember your child is 8 years old. How can I support you today?'), kind: undefined };
  assert.equal(isConversationMessage(oldError), false);
  assert.equal(isConversationMessage(greeting), false);
  assert.equal(isConversationMessage({ ...oldError, kind: 'chat' }), true);
  assert.equal(isConversationMessage({ ...oldError, sender: 'user' }), true);
  assert.equal(isConversationMessage({ ...oldError, kind: 'notice' }), false);
});

test('saved snapshots reconcile optimistic messages by document ID', () => {
  const user = message(1, 'user', 'Hello');
  const bot = message(2, 'bot', 'Hi');
  assert.deepEqual(mergeMessages([user, bot], [user, bot]), [user, bot]);
  assert.deepEqual(mergeMessages([user], [user, bot]), [user, bot]);
});

test('signed-out requests are rejected before callable invocation', async () => {
  let calls = 0;
  const { queryGPT } = loadQueryGPT({ user: null, call: async () => { calls++; } });
  await assert.rejects(queryGPT('primary', 'message-id'), { code: 'authentication' });
  assert.equal(calls, 0);
});

test('client sends only a saved message ID and reads a successful reply', async () => {
  let payload;
  let callable;
  const { queryGPT } = loadQueryGPT({
    user: { uid: 'user-1' },
    onCallable: name => { callable = name; },
    call: async data => { payload = data; return { data: { reply: '  A quieter space may help.  ' } }; },
  });
  assert.equal(await queryGPT('primary', 'message-id'), 'A quieter space may help.');
  assert.equal(callable, 'askHandsAssistant');
  assert.deepEqual(payload, { childId: 'primary', messageId: 'message-id' });
});

test('Expo client source has no OpenAI key, model switch, client SDK, or OpenAI request', () => {
  const roots = ['utils', 'screens', 'firebase', 'components', 'navigation', 'theme'];
  const files = ['App.js', 'index.ts', 'app.json', '.env.example'];
  const visit = directory => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const target = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(target);
      else if (/\.(?:ts|tsx|js|jsx|json)$/.test(entry.name)) files.push(target);
    }
  };
  for (const root of roots) visit(path.resolve(process.cwd(), root));
  const forbidden = /OPENAI_API_KEY|EXPO_PUBLIC_(?:OPENAI|AI_MODE)|api\.openai\.com|(?:from\s+['"]openai['"]|require\(['"]openai['"]\))|new\s+OpenAI\s*\(|responses\.create\s*\(|gpt-(?:6-luna|4o)/i;
  for (const file of files) {
    const source = fs.readFileSync(path.resolve(process.cwd(), file), 'utf8');
    assert.doesNotMatch(source, forbidden, `${file} must not contain OpenAI calls, keys, or model selection`);
  }
  const clientPackage = require('../package.json');
  assert.equal(clientPackage.dependencies?.openai, undefined);
});

test('invalid IDs and empty replies are safely rejected', async () => {
  let calls = 0;
  const { queryGPT } = loadQueryGPT({
    user: { uid: 'user-1' },
    call: async () => { calls++; return { data: { reply: '' } }; },
  });
  await assert.rejects(queryGPT('bad/id', 'valid-id'), { code: 'validation' });
  await assert.rejects(queryGPT('primary', 'bad/id'), { code: 'validation' });
  assert.equal(calls, 0);
  await assert.rejects(queryGPT('primary', 'valid-id'), { code: 'invalid_response' });
  assert.equal(calls, 1);
});

test('callable errors expose only safe messages', async () => {
  const rawSecret = 'secret response detail';
  for (const [remote, local] of [
    ['functions/unauthenticated', 'authentication'],
    ['functions/resource-exhausted', 'rate_limit'],
    ['functions/unavailable', 'network'],
    ['functions/deadline-exceeded', 'timeout'],
    ['functions/internal', 'service'],
  ]) {
    const { queryGPT } = loadQueryGPT({
      user: { uid: 'user-1' },
      call: async () => { throw Object.assign(new Error(rawSecret), { code: remote }); },
    });
    await assert.rejects(queryGPT('primary', 'valid-id'), error => error.code === local && !error.message.includes(rawSecret));
  }
});

test('pre-cancelled requests do not invoke the callable', async () => {
  let calls = 0;
  const controller = new AbortController();
  controller.abort();
  const { queryGPT } = loadQueryGPT({ user: { uid: 'user-1' }, call: async () => { calls++; } });
  await assert.rejects(queryGPT('primary', 'message-id', { signal: controller.signal }), { code: 'cancelled' });
  assert.equal(calls, 0);
});

test('failed user save prevents AI call; retry uses the same user document ID', async () => {
  const turn = makeTurn();
  const ids = [];
  let attempts = 0;
  let aiCalls = 0;
  const deps = dependencies({
    save: async item => { ids.push(item.id); if (++attempts === 1) throw new Error('Storage unavailable'); },
    reply: async () => { aiCalls++; return 'Answer'; },
  });
  await assert.rejects(runChatTurn(turn, deps), /Storage unavailable/);
  assert.equal(aiCalls, 0);
  await runChatTurn(turn, deps);
  assert.deepEqual(ids, ['1', '1', '2']);
  assert.equal(aiCalls, 1);
});

test('retry after backend failure reuses the saved user message', async () => {
  const turn = makeTurn();
  const ids = [];
  let attempts = 0;
  const deps = dependencies({
    save: async item => { ids.push(item.id); },
    reply: async messageId => {
      assert.equal(messageId, '1');
      if (++attempts === 1) throw new Error('API unavailable');
      return 'Answer';
    },
  });
  await assert.rejects(runChatTurn(turn, deps), /API unavailable/);
  await runChatTurn(turn, deps);
  assert.deepEqual(ids, ['1', '2']);
});

test('a development mock reply follows the normal assistant save and history path', async () => {
  const turn = makeTurn();
  const saved = [];
  const mockReply = 'Development mock reply: Try one small, comfortable activity together and notice what works. What would you like to explore next?';
  await runChatTurn(turn, dependencies({
    save: async message => saved.push(message),
    reply: async id => { assert.equal(id, turn.user.id); return mockReply; },
  }));
  assert.deepEqual(saved.map(message => [message.id, message.sender, message.kind]), [
    ['1', 'user', 'chat'], ['2', 'bot', 'chat'],
  ]);
  assert.equal(saved[1].text, mockReply);
  assert.equal(turn.assistantSaved, true);
  assert.deepEqual(mergeMessages([], saved), saved);
});

test('retry after answer save failure reuses the generated answer without another AI request', async () => {
  const turn = makeTurn();
  let botSaves = 0;
  let aiCalls = 0;
  const answers = [];
  const deps = dependencies({
    save: async item => {
      if (item.sender === 'bot') { answers.push(item); if (++botSaves === 1) throw new Error('Save failed'); }
    },
    reply: async () => { aiCalls++; return 'Answer'; },
  });
  await assert.rejects(runChatTurn(turn, deps), /Save failed/);
  await runChatTurn(turn, deps);
  assert.equal(aiCalls, 1);
  assert.equal(turn.assistantSaved, true);
  assert.deepEqual(answers[0], answers[1]);
});

test('simultaneous retries run one AI request', async () => {
  const turn = makeTurn();
  let calls = 0;
  const deps = dependencies({ reply: async () => { calls++; return 'Answer'; } });
  await Promise.all([runChatTurn(turn, deps), runChatTurn(turn, deps)]);
  assert.equal(calls, 1);
});

test('cancellation while saving prevents a subsequent AI call', async () => {
  const turn = makeTurn();
  const controller = new AbortController();
  let finishSave;
  const operation = runChatTurn(turn, dependencies({
    signal: controller.signal,
    save: () => new Promise(resolve => { finishSave = resolve; }),
    reply: async () => { assert.fail('No AI request after cancellation'); },
  }));
  controller.abort();
  await assert.rejects(operation, /cancelled/);
  finishSave();
  assert.equal(turn.assistant, undefined);
});

test('late API completion after unmount cannot publish or save an answer', async () => {
  const turn = makeTurn();
  turn.userSaved = true;
  const controller = new AbortController();
  let finishReply;
  const operation = runChatTurn(turn, dependencies({
    signal: controller.signal,
    save: async () => { assert.fail('No answer save after cancellation'); },
    onChange: () => { assert.fail('No UI update after cancellation'); },
    reply: () => new Promise(resolve => { finishReply = resolve; }),
  }));
  controller.abort();
  await assert.rejects(operation, /cancelled/);
  finishReply('Late answer');
  assert.equal(turn.assistant, undefined);
});
