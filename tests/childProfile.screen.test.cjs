const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const React = require('react');
const renderer = require('react-test-renderer');
const ts = require('typescript');

function loadScreen(services) {
  const file = path.resolve(process.cwd(), 'screens/ChildProfileScreen.tsx');
  const compiled = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mocks = {
    '@react-navigation/native': {
      useNavigation: () => ({ navigate: (...args) => services.navigations.push(args) }),
      useRoute: () => ({ params: undefined }),
    },
    'react-native': { ActivityIndicator: 'ActivityIndicator', ScrollView: 'ScrollView', Text: 'Text', View: 'View', StyleSheet: { create: value => value } },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' },
    '../components/AppButton': { __esModule: true, default: ({ label, onPress, disabled }) => React.createElement('Button', { onPress, disabled }, label) },
    '../components/ChildProfileSwitcher': { __esModule: true, default: () => null },
    '../components/SectionCard': { __esModule: true, default: ({ title, children }) => React.createElement('Card', {}, React.createElement('Text', {}, title), children) },
    '../firebase/ActiveChildContext': { useActiveChild: () => ({ state: services.state, refresh: async () => {} }) },
    '../firebase/emulators': { useFirebaseEmulators: services.emulators ?? true },
    '../theme': { colors: new Proxy({}, { get: () => '#234' }), spacing: new Proxy({}, { get: () => 8 }), type: new Proxy({}, { get: () => ({}) }) },
    '../utils/profileDisplay': { profileSections: () => [] },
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

test('new child profile offers questionnaire and PDF routes immediately', async () => {
  const services = { state: { status: 'missing' }, navigations: [] };
  const Screen = loadScreen(services);
  let root;
  await renderer.act(async () => { root = renderer.create(React.createElement(Screen)); });
  const button = label => root.root.findAllByType('Button').find(node => node.children.join(' ') === label);
  assert.ok(button('Complete questionnaire'));
  assert.ok(button('Upload a PDF'));
  await renderer.act(async () => { button('Complete questionnaire').props.onPress(); button('Upload a PDF').props.onPress(); });
  assert.deepEqual(services.navigations, [['Questionnaire', { mode: 'create' }], ['Documents']]);
  await renderer.act(async () => { root.unmount(); });
});

test('PDF profile keeps document management available and invites questionnaire answers', async () => {
  const services = { state: { status: 'ready', child: { id: 'new-child', questionnaire: {} } }, navigations: [] };
  const Screen = loadScreen(services);
  let root;
  await renderer.act(async () => { root = renderer.create(React.createElement(Screen)); });
  const labels = root.root.findAllByType('Button').map(node => node.children.join(' '));
  assert.ok(labels.includes('Manage Documents'));
  assert.ok(labels.includes('Add questionnaire answers'));
  await renderer.act(async () => { root.unmount(); });
});
