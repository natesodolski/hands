const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const React = require('react');
const renderer = require('react-test-renderer');
const ts = require('typescript');

function loadScreen(services) {
  const file = path.resolve(process.cwd(), 'screens/DocumentsScreen.tsx');
  const source = fs.readFileSync(file, 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS,
    jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mocks = {
    'expo-document-picker': { getDocumentAsync: async () => services.picked || { canceled: true } },
    'firebase/auth': { getAuth: () => services.auth },
    'react-native': {
      ActivityIndicator: 'ActivityIndicator', Alert: { alert: () => {} }, Platform: { OS: 'web' },
      Pressable: 'Pressable', ScrollView: 'ScrollView', Text: 'Text', TextInput: 'TextInput', View: 'View',
      StyleSheet: { create: value => value },
    },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' },
    '../components/AppButton': { __esModule: true, default: ({ label, onPress, disabled }) => React.createElement('Button', { onPress, disabled }, label) },
    '../components/SectionCard': { __esModule: true, default: ({ title, children }) => React.createElement('Card', {}, React.createElement('Text', {}, title), children) },
    '../firebase/ActiveChildContext': { useActiveChild: () => ({ state: services.state, refresh: async () => services.refresh?.() }) },
    '../firebase/childProfiles': { createChildProfile: async questionnaire => {
      services.createdProfiles = (services.createdProfiles || 0) + 1;
      assert.deepEqual(questionnaire, {});
      return 'new-child';
    } },
    '../firebase/firebaseConfig': { firebaseApp: {} },
    '../firebase/documentConsent': { uploadNotice: (file, child) => `${file} will be uploaded for ${child}` },
    '../firebase/documentService': {
      listenDocuments: (childId, onItems) => {
        const entry = { childId, onItems, stopped: false };
        services.listeners.push(entry);
        return () => { entry.stopped = true; };
      },
      reconcile: async () => {},
      getUploadPolicy: async () => ({ consentVersion: 3, processingMode: 'local-only', storage: 'Firebase development emulators' }),
      uploadDocument: async () => { services.uploads = (services.uploads || 0) + 1; },
      validatePickedPdf: asset => {
        if (!asset.name?.endsWith('.pdf') || !asset.size || asset.size > 10 * 1024 * 1024) throw new Error('Choose a PDF up to 10 MiB.');
      },
    },
    '../firebase/emulators': { useFirebaseEmulators: services.emulators ?? true },
    '../theme': {
      colors: new Proxy({}, { get: () => '#234' }),
      spacing: new Proxy({}, { get: () => 8 }),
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
  try { instance._compile(compiled, file); return instance.exports.default; }
  finally { Module._load = previous; }
}

function shown(root) { return root.root.findAllByType('Text').map(node => node.children.join(' ')).join(' '); }
function item(name) { return { id: name, displayName: name, originalFilename: 'fictional.pdf',
  sizeBytes: 100, status: 'uploaded', category: 'other', createdAt: { toDate: () => new Date(0) } }; }

test('switching children and accounts clears stale document listeners and lists', async () => {
  const services = { auth: { currentUser: { uid: 'user-a' } }, listeners: [],
    state: { status: 'ready', child: { id: 'child-a', displayName: 'Child A' } } };
  const Screen = loadScreen(services);
  let root;
  await renderer.act(async () => { root = renderer.create(React.createElement(Screen)); });
  await renderer.act(async () => { services.listeners[0].onItems([{ ...item('Alpha report'), status: 'needs-ocr' }], false); });
  assert.match(shown(root), /Alpha report/);
  assert.match(shown(root), /Needs OCR/);
  services.state = { status: 'ready', child: { id: 'child-b', displayName: 'Child B' } };
  await renderer.act(async () => { root.update(React.createElement(Screen)); });
  assert.equal(services.listeners[0].stopped, true);
  assert.doesNotMatch(shown(root), /Alpha report/);
  await renderer.act(async () => {
    services.listeners[0].onItems([item('Stale report')], false);
    services.listeners[1].onItems([item('Beta report')], false);
  });
  assert.match(shown(root), /Beta report/);
  assert.doesNotMatch(shown(root), /Stale report/);
  services.auth.currentUser = null;
  await renderer.act(async () => { root.update(React.createElement(Screen)); });
  assert.equal(services.listeners[1].stopped, true);
  assert.doesNotMatch(shown(root), /Beta report/);
  await renderer.act(async () => { root.unmount(); });
});

test('emulator-disabled mode refuses document operations', async () => {
  const services = { emulators: false, auth: { currentUser: { uid: 'user-a' } }, listeners: [],
    state: { status: 'ready', child: { id: 'child-a', displayName: 'Child A' } } };
  const Screen = loadScreen(services);
  let root;
  await renderer.act(async () => { root = renderer.create(React.createElement(Screen)); });
  assert.match(shown(root), /Local document storage is disabled/);
  assert.equal(services.listeners.length, 0);
  await renderer.act(async () => { root.unmount(); });
});

test('each selected PDF requires consent and cancel uploads no bytes', async () => {
  const services = { auth: { currentUser: { uid: 'user-a' } }, listeners: [], uploads: 0,
    picked: { canceled: false, assets: [{ name: 'fictional.pdf', size: 100, uri: 'file:///fictional.pdf', mimeType: 'application/pdf' }] },
    state: { status: 'ready', child: { id: 'child-a', displayName: 'Child A' } } };
  const Screen = loadScreen(services);
  let root;
  await renderer.act(async () => { root = renderer.create(React.createElement(Screen)); });
  const button = label => root.root.findAllByType('Button').find(node => node.children.join(' ') === label);
  await renderer.act(async () => { await button('Select PDF').props.onPress(); });
  assert.match(shown(root), /fictional.pdf will be uploaded for Child A/);
  assert.equal(button('Upload this PDF').props.disabled, true);
  await renderer.act(async () => { button('Cancel').props.onPress(); });
  assert.equal(services.uploads, 0);
  await renderer.act(async () => { await button('Select PDF').props.onPress(); });
  assert.equal(button('Upload this PDF').props.disabled, true);
  await renderer.act(async () => { root.unmount(); });
});

test('first PDF selection creates a child only for a valid file and opens consent review', async () => {
  const services = { auth: { currentUser: { uid: 'user-a' } }, listeners: [], uploads: 0,
    picked: { canceled: true }, state: { status: 'missing' } };
  services.refresh = () => { services.state = { status: 'ready', child: { id: 'new-child', displayName: 'Child profile' } }; };
  const Screen = loadScreen(services);
  let root;
  await renderer.act(async () => { root = renderer.create(React.createElement(Screen)); });
  const button = label => root.root.findAllByType('Button').find(node => node.children.join(' ') === label);
  assert.match(shown(root), /Start with a PDF/);
  await renderer.act(async () => { await button('Select PDF').props.onPress(); });
  assert.equal(services.createdProfiles || 0, 0);
  services.picked = { canceled: false, assets: [{ name: 'wrong.txt', size: 100, uri: 'file:///wrong.txt' }] };
  await renderer.act(async () => { await button('Select PDF').props.onPress(); });
  assert.equal(services.createdProfiles || 0, 0);
  assert.match(shown(root), /Choose a PDF up to 10 MiB/);
  services.picked = { canceled: false, assets: [{ name: 'fictional.pdf', size: 100, uri: 'file:///fictional.pdf' }] };
  await renderer.act(async () => { await button('Select PDF').props.onPress(); root.update(React.createElement(Screen)); });
  assert.equal(services.createdProfiles, 1);
  assert.match(shown(root), /fictional.pdf will be uploaded for Child profile/);
  assert.equal(button('Upload this PDF').props.disabled, true);
  assert.equal(services.uploads, 0);
  await renderer.act(async () => { root.unmount(); });
});
