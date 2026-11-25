const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const React = require('react');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const renderer = require('react-test-renderer');
const ts = require('typescript');

function loadChatScreen(services) {
  const file = path.resolve(process.cwd(), 'screens/ChatbotScreen.tsx');
  const source = fs.readFileSync(file, 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const chatContext = require('../.test-build/chatContext');
  const chatTurn = require('../.test-build/chatTurn');
  const fakeNative = {
    ActivityIndicator: 'ActivityIndicator', FlatList: 'FlatList', KeyboardAvoidingView: 'KeyboardAvoidingView',
    Text: 'Text', TextInput: 'TextInput', TouchableOpacity: 'TouchableOpacity', View: 'View',
    Platform: { OS: 'web', select: value => value.default }, StyleSheet: { create: value => value },
  };
  const mocks = {
    'firebase/auth': { getAuth: () => services.auth },
    'firebase/firestore': services.firestore,
    'react-native': fakeNative,
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' },
    '../firebase/firebaseConfig': { db: {} },
    '../firebase/ActiveChildContext': { useActiveChild: () => ({ state: services.childState, refresh: async () => {} }) },
    '../firebase/childProfiles': {
      messagesRef: childId => ({ path: `users/user-1/children/${childId}/conversations/default/messages` }),
      messageRef: (childId, messageId) => ({ path: `users/user-1/children/${childId}/conversations/default/messages/${messageId}` }),
    },
    '../utils/chatContext': chatContext,
    '../utils/chatTurn': chatTurn,
    '../utils/queryGPT': services.queryGPT,
    '../theme': {
      colors: new Proxy({}, { get: () => '#234' }),
      spacing: new Proxy({}, { get: () => 8 }),
      radius: new Proxy({}, { get: () => 12 }),
      type: new Proxy({}, { get: () => ({}) }),
    },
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
    return instance.exports.default;
  } finally {
    Module._load = previous;
  }
}

function harness(save) {
  const listeners = { messages: null };
  const auth = { currentUser: { uid: 'user-1' } };
  let id = 0;
  const saved = [];
  const fireMessages = (records = []) => {
    listeners.messages?.next({
      docs: records.map(record => ({ id: record.id, metadata: { hasPendingWrites: false }, data: () => record })),
    });
  };
  const firestore = {
    collection: (...parts) => ({ path: parts.slice(1).join('/') }),
    doc: (...parts) => parts.length === 1 ? { id: `id-${++id}` } : { id: parts.at(-1), path: parts.slice(1).join('/') },
    limitToLast: count => ({ count }), orderBy: () => ({}), serverTimestamp: () => 'server-timestamp',
    query: reference => ({ ...reference, query: true }),
    onSnapshot: (reference, optionsOrNext, maybeNext, maybeError) => {
      const next = typeof optionsOrNext === 'function' ? optionsOrNext : maybeNext;
      const error = typeof optionsOrNext === 'function' ? maybeNext : maybeError;
      listeners.messages = { next, error };
      fireMessages();
      return () => { if (listeners.messages?.next === next) listeners.messages = null; };
    },
    setDoc: async (_ref, message) => { saved.push(message); await save(message); },
  };
  return { auth, firestore, listeners, saved, fireMessages,
    childState: { status: 'ready', child: { id: 'primary', questionnaire: { childAge: '8' } } } };
}

function sendButton(root) {
  return root.root.findByProps({ accessibilityLabel: 'Send message' });
}
function input(root) {
  return root.root.findByProps({ accessibilityLabel: 'Message Hands Assistant' });
}
function text(root) {
  return root.root.findAllByType('Text').map(node => node.children.join(' ')).join(' ');
}

test('screen blocks a new message after failed user save and retries the same message', async () => {
  let attempts = 0;
  let aiCalls = 0;
  const services = harness(async message => {
    if (message.sender === 'user' && ++attempts === 1) throw new Error('No storage');
  });
  const ChatScreen = loadChatScreen({ ...services, queryGPT: { queryGPT: async () => { aiCalls++; return 'A quiet option'; }, ChatRequestError: class extends Error {} } });
  let root;
  await renderer.act(async () => { root = renderer.create(React.createElement(ChatScreen)); });
  await renderer.act(async () => { input(root).props.onChangeText('Hand dryers are hard'); });
  await renderer.act(async () => { sendButton(root).props.onPress(); });
  assert.equal(aiCalls, 0);
  assert.equal(sendButton(root).props.disabled, true);
  assert.match(text(root), /message could not be saved/);
  // Find by visible label because React creates a new element per render.
  const retryButton = root.root.findAllByType('TouchableOpacity').find(node => node.findAllByType('Text').some(label => label.children.includes('Retry message')));
  assert.ok(retryButton);
  await renderer.act(async () => { retryButton.props.onPress(); });
  assert.equal(aiCalls, 1);
  assert.equal(services.saved.filter(item => item.sender === 'user').length, 2);
  assert.equal(new Set(services.saved.filter(item => item.sender === 'user').map(item => item.id)).size, 1);
  assert.equal(sendButton(root).props.disabled, true); // Empty draft after send.
  await renderer.act(async () => { root.unmount(); });
});

test('the screen never writes an assistant answer to Firestore', async () => {
  let aiCalls = 0;
  const services = harness(async message => { assert.equal(message.sender, 'user'); });
  const ChatScreen = loadChatScreen({ ...services, queryGPT: { queryGPT: async () => { aiCalls++; return 'Try a quieter space'; }, ChatRequestError: class extends Error {} } });
  let root;
  await renderer.act(async () => { root = renderer.create(React.createElement(ChatScreen)); });
  await renderer.act(async () => { input(root).props.onChangeText('What could help?'); });
  await renderer.act(async () => { sendButton(root).props.onPress(); });
  assert.equal(aiCalls, 1);
  assert.equal(services.saved.length, 1);
  assert.equal(services.saved[0].sender, 'user');
  await renderer.act(async () => { services.listeners.messages.error(new Error('Offline')); });
  await renderer.act(async () => {
    const reload = root.root.findAllByType('TouchableOpacity').find(node => node.findAllByType('Text').some(label => label.children.includes('Retry loading')));
    reload.props.onPress();
  });
  assert.equal(aiCalls, 1);
  await renderer.act(async () => { root.unmount(); });
});

test('a late confirmed answer clears the retry state without another AI call', async () => {
  let aiCalls = 0;
  const services = harness(async () => {});
  const ChatScreen = loadChatScreen({ ...services, queryGPT: {
    queryGPT: async () => { aiCalls++; throw new Error('Timeout after backend save'); },
    ChatRequestError: class extends Error {},
  } });
  let root;
  await renderer.act(async () => { root = renderer.create(React.createElement(ChatScreen)); });
  await renderer.act(async () => { input(root).props.onChangeText('What could help?'); });
  await renderer.act(async () => { sendButton(root).props.onPress(); });
  assert.match(text(root), /Retry message/);
  await renderer.act(async () => { services.fireMessages([
    { ...services.saved[0] },
    { id: `reply_${services.saved[0].id}`, sender: 'bot', childId: 'primary', text: 'A quieter space may help', kind: 'chat', createdAt: Date.now() },
  ]); });
  assert.doesNotMatch(text(root), /Retry message/);
  await renderer.act(async () => { input(root).props.onChangeText('Another question'); });
  assert.equal(sendButton(root).props.disabled, false);
  assert.equal(aiCalls, 1);
  await renderer.act(async () => { root.unmount(); });
});

test('switching active children clears the previous child conversation and scopes new writes', async () => {
  const services = harness(async () => {});
  services.queryGPT = { queryGPT: async () => 'A helpful answer', ChatRequestError: class extends Error {} };
  const ChatScreen = loadChatScreen(services);
  let root;
  await renderer.act(async () => { root = renderer.create(React.createElement(ChatScreen)); });
  await renderer.act(async () => {
    services.fireMessages([{ id: 'old', sender: 'user', childId: 'primary', text: 'FIRST CHILD HISTORY', createdAt: 1, kind: 'chat' }]);
  });
  assert.deepEqual(root.root.findByType('FlatList').props.data.map(item => item.text), ['FIRST CHILD HISTORY']);
  await renderer.act(async () => { root.root.findByProps({ accessibilityLabel: 'Search documents' }).props.onPress(); });
  assert.equal(root.root.findByProps({ accessibilityLabel: 'Search documents' }).props.accessibilityState.checked, true);
  services.childState = { status: 'ready', child: { id: 'second', questionnaire: { childAge: '9' } } };
  await renderer.act(async () => { root.update(React.createElement(ChatScreen)); });
  assert.deepEqual(root.root.findByType('FlatList').props.data, []);
  assert.equal(root.root.findByProps({ accessibilityLabel: 'Search documents' }).props.accessibilityState.checked, false);
  await renderer.act(async () => { root.root.findByProps({ accessibilityLabel: 'Search documents' }).props.onPress(); });
  await renderer.act(async () => { input(root).props.onChangeText('Question for second child'); });
  await renderer.act(async () => { sendButton(root).props.onPress(); });
  assert.ok(services.saved.length >= 1);
  assert.ok(services.saved.every(item => item.childId === 'second'));
  assert.ok(services.saved.every(item => item.searchDocuments === true));
  await renderer.act(async () => { root.unmount(); });
});

test('switching children during an Assistant reply unlocks the new conversation and ignores the late reply', async () => {
  const services = harness(async () => {});
  let reply;
  services.queryGPT = { queryGPT: () => new Promise(resolve => { reply = resolve; }), ChatRequestError: class extends Error {} };
  const ChatScreen = loadChatScreen(services);
  let root;
  await renderer.act(async () => { root = renderer.create(React.createElement(ChatScreen)); });
  await renderer.act(async () => { input(root).props.onChangeText('Question for first child'); });
  await renderer.act(async () => { sendButton(root).props.onPress(); });
  assert.equal(sendButton(root).props.accessibilityState.busy, true);
  services.childState = { status: 'loading' };
  await renderer.act(async () => { root.update(React.createElement(ChatScreen)); });
  services.childState = { status: 'ready', child: { id: 'second', questionnaire: {} } };
  await renderer.act(async () => { root.update(React.createElement(ChatScreen)); });
  await renderer.act(async () => { input(root).props.onChangeText('Question for second child'); });
  assert.equal(sendButton(root).props.disabled, false);
  assert.equal(sendButton(root).props.accessibilityState.busy, false);
  await renderer.act(async () => { reply('LATE FIRST CHILD ANSWER'); });
  assert.deepEqual(root.root.findByType('FlatList').props.data, []);
  assert.doesNotMatch(text(root), /Retry message/);
  await renderer.act(async () => { root.unmount(); });
});
