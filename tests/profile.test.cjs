const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const React = require('react');
const renderer = require('react-test-renderer');
const ts = require('typescript');
const { profileSections } = require('../.test-build/profileDisplay');

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function loadScreen(name, services) {
  const file = path.resolve(process.cwd(), `screens/${name}.tsx`);
  const compiled = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const native = {
    ActivityIndicator: 'ActivityIndicator', KeyboardAvoidingView: 'KeyboardAvoidingView',
    ScrollView: 'ScrollView', Text: 'Text', View: 'View',
    useWindowDimensions: () => ({ width: 400 }), Platform: { OS: 'web' }, StyleSheet: { create: value => value },
  };
  const mocks = {
    '@react-navigation/native': { useNavigation: () => services.navigation, useRoute: () => services.route },
    'firebase/auth': { getAuth: () => services.auth, signOut: async () => {} },
    'react-native': native, 'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' },
    '../components/AppButton': { default: props => React.createElement('Button', props, props.label) },
    '../components/ChildProfileSwitcher': { default: () => React.createElement('ProfileSwitcher') },
    '../components/AppInput': { default: props => React.createElement('Input', props) },
    '../components/SectionCard': { default: ({ title, children }) => React.createElement('Card', { title }, React.createElement('Text', null, title), children) },
    '../components/YesNoQuestion': { default: props => React.createElement('YesNo', props) },
    '../firebase/ActiveChildContext': { useActiveChild: () => ({ state: services.state, refresh: services.refresh }) },
    '../firebase/childProfiles': services.profiles,
    '../firebase/emulators': { useFirebaseEmulators: true },
    '../firebase/firebaseConfig': { firebaseApp: {} },
    '../utils/onboarding': require('../.test-build/onboarding'),
    '../utils/questionnaireDraft': require('../.test-build/questionnaireDraft'),
    '../utils/profileDisplay': require('../.test-build/profileDisplay'),
    '../theme': { colors: new Proxy({}, { get: () => '#234' }), spacing: new Proxy({}, { get: () => 8 }), type: new Proxy({}, { get: () => ({}) }) },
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

function harness(state = { status: 'ready', child: { id: 'primary', questionnaire: { childAge: '8' } } }) {
  const calls = { navigations: [], popTo: [], creates: [], updates: [], refreshes: 0 };
  const auth = { currentUser: { uid: 'signed-in-user', displayName: '' } };
  const navigation = { navigate: (...args) => calls.navigations.push(args), popTo: (...args) => calls.popTo.push(args),
    goBack: () => {}, getParent: () => navigation };
  const profiles = { createChildProfile: async data => { calls.creates.push(data); return 'new-child'; },
    updateChildQuestionnaire: async (id, data) => { calls.updates.push({ id, data }); },
    migrateLegacyQuestionnaire: async () => 'primary' };
  return { state, auth, navigation, route: { params: undefined }, profiles, calls,
    refresh: async () => { calls.refreshes++; } };
}
function button(root, label) { return root.root.findAllByType('Button').find(node => node.props.label === label); }
function text(root) { return root.root.findAllByType('Text').map(node => node.children.join(' ')).join(' '); }
async function saveQuestionnaire(root, label) {
  for (let step = 0; step < 4; step++) await renderer.act(async () => { button(root, 'Continue').props.onPress(); });
  await renderer.act(async () => { button(root, label).props.onPress(); });
}

test('Home status follows the active child and opens review', async () => {
  const services = harness();
  const Screen = loadScreen('HomeScreen', services);
  let root;
  await renderer.act(async () => { root = renderer.create(React.createElement(Screen)); });
  assert.match(text(root), /Saved to your account/);
  assert.equal(root.root.findAllByType('ProfileSwitcher').length, 1);
  button(root, 'Review Child Profile').props.onPress();
  assert.deepEqual(services.calls.navigations, [['ChildProfile']]);
  await renderer.act(async () => { root.unmount(); });
});

test('profile display includes saved answers and arrays', () => {
  const answers = profileSections({ childAge: '8', height: ['120 cm', '4 ft'], hasSensoryIssues: false,
    hasCommunicationDifficulties: true, verbal: 'Uses AAC', hasEpilepsy: false,
    medicalIssues: 'Epilepsy: No.\nOther medical information: Migraines' }).flatMap(section => section.answers);
  assert.equal(answers.length, 17);
  assert.equal(answers.find(answer => answer.label === 'Height').value, '120 cm, 4 ft');
  assert.equal(answers.find(answer => answer.label === 'Communication details').value, 'Uses AAC');
});

test('Review Child Profile displays the active child and refreshes when it changes', async () => {
  const services = harness();
  services.route.params = { uid: 'another-user', updated: true };
  const Screen = loadScreen('ChildProfileScreen', services);
  let root;
  await renderer.act(async () => { root = renderer.create(React.createElement(Screen)); });
  assert.match(text(root), /Child's age 8/);
  assert.equal(root.root.findAllByType('ProfileSwitcher').length, 1);
  button(root, 'Update Child Profile').props.onPress();
  assert.deepEqual(services.calls.navigations, [['Questionnaire', { mode: 'edit' }]]);
  services.state = { status: 'ready', child: { id: 'primary', questionnaire: { childAge: '9' } } };
  await renderer.act(async () => { root.update(React.createElement(Screen)); });
  assert.match(text(root), /Child's age 9/);
  await renderer.act(async () => { root.unmount(); });
});

test('legacy fallback can be reviewed and missing profile opens questionnaire', async () => {
  const services = harness({ status: 'legacy', questionnaire: { childAge: '7' } });
  const Screen = loadScreen('ChildProfileScreen', services);
  let root;
  await renderer.act(async () => { root = renderer.create(React.createElement(Screen)); });
  assert.match(text(root), /Child's age 7/);
  services.state = { status: 'missing' };
  await renderer.act(async () => { root.update(React.createElement(Screen)); });
  button(root, 'Complete questionnaire').props.onPress();
  assert.deepEqual(services.calls.navigations, [['Questionnaire', { mode: 'create' }]]);
  await renderer.act(async () => { root.unmount(); });
});

test('new questionnaire creates a child and refreshes active child', async () => {
  const services = harness({ status: 'missing' });
  services.route.params = { mode: 'create' };
  const Screen = loadScreen('QuestionnaireScreen', services);
  let root;
  await renderer.act(async () => { root = renderer.create(React.createElement(Screen)); });
  await renderer.act(async () => { root.root.findByProps({ label: "Child's age" }).props.onChangeText('8'); });
  await saveQuestionnaire(root, 'Save profile');
  assert.equal(services.calls.creates[0].childAge, '8');
  assert.equal(services.calls.refreshes, 1);
  assert.deepEqual(services.calls.popTo, [['ChildProfile', { updated: true }]]);
  await renderer.act(async () => { root.unmount(); });
});

test('edit mode updates the same active child', async () => {
  const services = harness({ status: 'ready', child: { id: 'child-2', questionnaire: { childAge: '8' } } });
  services.route.params = { mode: 'edit' };
  const Screen = loadScreen('QuestionnaireScreen', services);
  let root;
  await renderer.act(async () => { root = renderer.create(React.createElement(Screen)); });
  assert.equal(root.root.findByProps({ label: "Child's age" }).props.value, '8');
  await saveQuestionnaire(root, 'Save Profile Changes');
  assert.equal(services.calls.creates.length, 0);
  assert.deepEqual(services.calls.updates.map(item => item.id), ['child-2']);
  assert.equal(services.calls.refreshes, 1);
  await renderer.act(async () => { root.unmount(); });
});

test('edit mode blocks a missing profile', async () => {
  const services = harness({ status: 'missing' });
  services.route.params = { mode: 'edit' };
  const Screen = loadScreen('QuestionnaireScreen', services);
  let root;
  await renderer.act(async () => { root = renderer.create(React.createElement(Screen)); });
  assert.match(text(root), /no saved child profile to update/);
  assert.equal(services.calls.updates.length, 0);
  await renderer.act(async () => { root.unmount(); });
});

test('a newly named empty profile invites answers and editing fills that child without creating another', async () => {
  const services = harness({ status: 'ready', child: { id: 'new-child', displayName: 'Sam', questionnaire: {} } });
  const Profile = loadScreen('ChildProfileScreen', services);
  let root;
  await renderer.act(async () => { root = renderer.create(React.createElement(Profile)); });
  assert.match(text(root), /Your profile is ready/);
  await renderer.act(async () => { button(root, 'Add questionnaire answers').props.onPress(); });
  assert.deepEqual(services.calls.navigations, [['Questionnaire', { mode: 'edit' }]]);
  await renderer.act(async () => { root.unmount(); });
  services.route.params = { mode: 'edit' };
  const Questionnaire = loadScreen('QuestionnaireScreen', services);
  await renderer.act(async () => { root = renderer.create(React.createElement(Questionnaire)); });
  await renderer.act(async () => { root.root.findByProps({ label: "Child's age" }).props.onChangeText('6'); });
  await saveQuestionnaire(root, 'Save Profile Changes');
  assert.equal(services.calls.creates.length, 0);
  assert.equal(services.calls.updates[0].id, 'new-child');
  assert.equal(services.calls.updates[0].data.childAge, '6');
  await renderer.act(async () => { root.unmount(); });
});
