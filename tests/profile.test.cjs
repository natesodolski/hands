const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const React = require('react');
const renderer = require('react-test-renderer');
const ts = require('typescript');

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { profileSections } = require('../.test-build/profileDisplay');

function loadScreen(name, services) {
  const file = path.resolve(process.cwd(), `screens/${name}.tsx`);
  const source = fs.readFileSync(file, 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const native = {
    ActivityIndicator: 'ActivityIndicator', KeyboardAvoidingView: 'KeyboardAvoidingView',
    ScrollView: 'ScrollView', Text: 'Text', View: 'View',
    useWindowDimensions: () => ({ width: 400 }),
    Platform: { OS: 'web' }, StyleSheet: { create: value => value },
  };
  const button = ({ label, onPress, ...props }) => React.createElement('Button', { label, onPress, ...props }, label);
  const card = ({ title, children }) => React.createElement('Card', { title }, React.createElement('Text', null, title), children);
  const input = props => React.createElement('Input', props);
  const yesNo = props => React.createElement('YesNo', props);
  const mocks = {
    '@react-navigation/native': { useNavigation: () => services.navigation, useRoute: () => services.route },
    'firebase/auth': { getAuth: () => services.auth, signOut: async () => {} },
    'firebase/firestore': services.firestore,
    'react-native': native,
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' },
    '../components/AppButton': { default: button },
    '../components/AppInput': { default: input },
    '../components/SectionCard': { default: card },
    '../components/YesNoQuestion': { default: yesNo },
    '../firebase/firebaseConfig': { db: {}, firebaseApp: {} },
    '../utils/onboarding': require('../.test-build/onboarding'),
    '../utils/questionnaireDraft': require('../.test-build/questionnaireDraft'),
    '../utils/profileDisplay': require('../.test-build/profileDisplay'),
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

function harness(initialQuestionnaire = { childAge: '8' }) {
  const calls = { documents: [], navigations: [], writes: [], popTo: [], listener: null };
  const auth = { currentUser: { uid: 'signed-in-user', displayName: '' } };
  let questionnaire = initialQuestionnaire;
  const navigation = {
    navigate: (...args) => calls.navigations.push(args),
    popTo: (...args) => calls.popTo.push(args),
    goBack: () => {},
    getParent: () => navigation,
  };
  const firestore = {
    doc: (_db, ...segments) => {
      const document = segments.join('/'); calls.documents.push(document); return document;
    },
    onSnapshot: (_document, next, error) => {
      calls.listener = { next, error };
      next({ data: () => ({ questionnaire }) });
      return () => { calls.listener = null; };
    },
    getDoc: async () => ({ data: () => ({ questionnaire }) }),
    setDoc: async (document, data, options) => {
      calls.writes.push({ document, data, options });
      questionnaire = { ...questionnaire, ...data.questionnaire };
    },
    serverTimestamp: () => 'SERVER_TIMESTAMP',
  };
  return { auth, navigation, route: { params: undefined }, firestore, calls,
    update: value => { questionnaire = value; calls.listener?.next({ data: () => ({ questionnaire }) }); } };
}

function button(root, label) { return root.root.findAllByType('Button').find(node => node.props.label === label); }
function text(root) { return root.root.findAllByType('Text').map(node => node.children.join(' ')).join(' '); }

test('Home offers Review Child Profile and opens the profile route', async () => {
  const services = harness();
  const Home = loadScreen('HomeScreen', services);
  let root;
  await renderer.act(async () => { root = renderer.create(React.createElement(Home)); });
  assert.ok(button(root, 'Review Child Profile'));
  button(root, 'Review Child Profile').props.onPress();
  assert.deepEqual(services.calls.navigations, [['ChildProfile']]);
  await renderer.act(async () => { root.unmount(); });
});

test('profile display includes all questionnaire questions, readable values, and arrays', () => {
  const sections = profileSections({ childAge: '8', height: ['120 cm', '4 ft'], hasSensoryIssues: false, hasCommunicationDifficulties: true, verbal: 'Uses AAC', hasEpilepsy: false, medicalIssues: 'Epilepsy: No.\nOther medical information: Migraines' });
  const answers = sections.flatMap(section => section.answers);
  assert.equal(answers.length, 17);
  assert.equal(answers.find(answer => answer.label === 'Height').value, '120 cm, 4 ft');
  assert.equal(answers.find(answer => answer.label === 'Sensory sensitivities').value, 'No');
  assert.equal(answers.find(answer => answer.label === 'Communication details').value, 'Uses AAC');
  assert.equal(answers.find(answer => answer.label === 'Other medical information').value, 'Migraines');
  assert.equal(answers.find(answer => answer.label === 'Sleep patterns').value, 'Not provided');
  assert.ok(sections.every(section => section.title && section.answers.length));
});

test('profile screen scopes reads to the signed-in UID and refreshes after update', async () => {
  const services = harness({ childAge: '8', hasEpilepsy: false });
  services.route.params = { uid: 'another-user', updated: true };
  const Screen = loadScreen('ChildProfileScreen', services);
  let root;
  await renderer.act(async () => { root = renderer.create(React.createElement(Screen)); });
  assert.deepEqual(services.calls.documents, ['users/signed-in-user']);
  assert.match(text(root), /Child's age 8/);
  assert.match(text(root), /Child profile saved/);
  assert.ok(button(root, 'Update Child Profile'));
  button(root, 'Update Child Profile').props.onPress();
  assert.deepEqual(services.calls.navigations, [['Questionnaire', { mode: 'edit' }]]);
  await renderer.act(async () => { services.update({ childAge: '9' }); });
  assert.match(text(root), /Child's age 9/);
  await renderer.act(async () => { root.unmount(); });
});

test('missing, loading, error, and signed-out states are distinct', async () => {
  const services = harness(null);
  const Screen = loadScreen('ChildProfileScreen', services);
  let root;
  await renderer.act(async () => { root = renderer.create(React.createElement(Screen)); });
  assert.match(text(root), /No child profile yet/);
  button(root, 'Complete Child Profile').props.onPress();
  assert.deepEqual(services.calls.navigations, [['Questionnaire', { mode: 'create' }]]);
  await renderer.act(async () => { services.calls.listener.error(new Error('private failure')); });
  assert.match(text(root), /could not load your child profile/);
  assert.doesNotMatch(text(root), /private failure/);
  await renderer.act(async () => { services.auth.currentUser = null; root.update(React.createElement(Screen)); });
  assert.match(text(root), /Please sign in/);
  await renderer.act(async () => { root.unmount(); });

  const delayed = harness();
  delayed.firestore.onSnapshot = () => () => {};
  const LoadingScreen = loadScreen('ChildProfileScreen', delayed);
  await renderer.act(async () => { root = renderer.create(React.createElement(LoadingScreen)); });
  assert.match(text(root), /Loading your child profile/);
  await renderer.act(async () => { root.unmount(); });
});

test('edit mode prefills the existing form and saves to the same profile with a server timestamp', async () => {
  const services = harness({ childAge: '8', hasSensoryIssues: true, sensoryDetails: 'Loud hand dryers', customField: 'keep me' });
  services.route.params = { mode: 'edit' };
  const Screen = loadScreen('QuestionnaireScreen', services);
  let root;
  await renderer.act(async () => { root = renderer.create(React.createElement(Screen)); });
  assert.equal(root.root.findByProps({ label: "Child's age" }).props.value, '8');
  for (let step = 0; step < 4; step++) await renderer.act(async () => { button(root, 'Continue').props.onPress(); });
  assert.ok(button(root, 'Save Profile Changes'));
  await renderer.act(async () => { button(root, 'Save Profile Changes').props.onPress(); });
  assert.equal(services.calls.writes.length, 1);
  assert.equal(services.calls.writes[0].document, 'users/signed-in-user');
  assert.deepEqual(services.calls.writes[0].options, { merge: true });
  assert.equal(services.calls.writes[0].data.questionnaire.childAge, '8');
  assert.equal(services.calls.writes[0].data.questionnaire.updatedAt, 'SERVER_TIMESTAMP');
  assert.deepEqual(services.calls.popTo, [['ChildProfile', { updated: true }]]);
  await renderer.act(async () => { root.unmount(); });
});

test('edit mode blocks a missing profile and shows a recoverable load error', async () => {
  const services = harness(null);
  services.route.params = { mode: 'edit' };
  const Screen = loadScreen('QuestionnaireScreen', services);
  let root;
  await renderer.act(async () => { root = renderer.create(React.createElement(Screen)); });
  assert.match(text(root), /no saved child profile to update/);
  assert.ok(button(root, 'Retry loading'));
  assert.equal(services.calls.writes.length, 0);
  await renderer.act(async () => { root.unmount(); });
});

test('saving keeps the form busy and a failed write leaves answers available', async () => {
  const services = harness({ childAge: '8' });
  services.route.params = { mode: 'edit' };
  let rejectWrite;
  services.firestore.setDoc = () => new Promise((_resolve, reject) => { rejectWrite = reject; });
  const Screen = loadScreen('QuestionnaireScreen', services);
  let root;
  await renderer.act(async () => { root = renderer.create(React.createElement(Screen)); });
  for (let step = 0; step < 4; step++) await renderer.act(async () => { button(root, 'Continue').props.onPress(); });
  await renderer.act(async () => { button(root, 'Save Profile Changes').props.onPress(); });
  assert.equal(button(root, 'Save Profile Changes').props.loading, true);
  await renderer.act(async () => { rejectWrite(new Error('private backend detail')); });
  assert.match(text(root), /Could not save the child profile/);
  assert.doesNotMatch(text(root), /private backend detail/);
  assert.equal(button(root, 'Save Profile Changes').props.loading, false);
  assert.equal(services.calls.popTo.length, 0);
  await renderer.act(async () => { root.unmount(); });
});
