const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const React = require('react');
const renderer = require('react-test-renderer');
const ts = require('typescript');

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const alex = { id: 'alex', displayName: 'Alex', questionnaire: {} };
const sam = { id: 'sam', displayName: 'Sam', questionnaire: {} };

function harness() {
  const services = {
    state: { status: 'ready', child: alex }, loads: 0, selections: [], profiles: [alex, sam],
    renames: [], creates: [], refreshes: 0,
    list: async () => { services.loads++; return services.profiles; },
    select: async id => { services.selections.push(id); services.state = { status: 'ready', child: services.profiles.find(child => child.id === id) }; },
    rename: async (id, name) => {
      services.renames.push({ id, name });
      services.profiles = services.profiles.map(child => child.id === id ? { ...child, displayName: name } : child);
      services.state = { status: 'ready', child: services.profiles.find(child => child.id === id) };
    },
    create: async name => {
      services.creates.push(name);
      const child = { id: 'new-child', displayName: name, questionnaire: {} };
      services.profiles = [...services.profiles, child];
      services.state = { status: 'ready', child };
      return child.id;
    },
  };
  const file = path.resolve(process.cwd(), 'components/ChildProfileSwitcher.tsx');
  const compiled = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mocks = {
    'react-native': { ActivityIndicator: 'ActivityIndicator', Pressable: 'Pressable', Text: 'Text', View: 'View', StyleSheet: { create: value => value } },
    '../firebase/ActiveChildContext': { useActiveChild: () => ({ state: services.state, selectChild: id => services.select(id), refresh: async () => { services.refreshes++; } }) },
    '../firebase/childProfiles': {
      listChildProfiles: () => services.list(), MAX_CHILD_PROFILE_NAME_LENGTH: 120,
      renameChildProfile: (id, name) => services.rename(id, name), createNamedChildProfile: name => services.create(name),
    },
    './AppButton': { default: props => React.createElement('Button', props, props.label) },
    './AppInput': { default: props => React.createElement('Input', props, props.error) },
    './SectionCard': { default: ({ title, children }) => React.createElement('Card', { title }, children) },
    '../theme': { colors: {}, spacing: {}, radius: {}, type: {} },
  };
  const instance = new Module(file, module);
  instance.filename = file;
  instance.paths = Module._nodeModulePaths(path.dirname(file));
  const previous = Module._load;
  Module._load = function(request, parent, isMain) {
    return Object.hasOwn(mocks, request) ? mocks[request] : previous.call(this, request, parent, isMain);
  };
  try { instance._compile(compiled, file); }
  finally { Module._load = previous; }
  return { services, Screen: instance.exports.default };
}

function button(root, label) { return root.root.findAllByType('Button').find(node => node.props.label === label); }
function text(root) { return root.root.findAllByType('Text').map(node => node.children.join(' ')).join(' '); }
function option(root, label) { return root.root.findByProps({ accessibilityRole: 'radio', accessibilityLabel: label }); }
async function render(Screen) {
  let root;
  await renderer.act(async () => { root = renderer.create(React.createElement(Screen)); });
  return root;
}

test('switcher loads profiles on demand, marks the active child, and persists a new selection through the context', async () => {
  const { services, Screen } = harness();
  const root = await render(Screen);
  assert.equal(services.loads, 0);
  assert.match(text(root), /Alex/);
  await renderer.act(async () => { button(root, 'Switch profile').props.onPress(); });
  assert.equal(services.loads, 1);
  assert.equal(option(root, 'Alex').props.accessibilityState.checked, true);
  await renderer.act(async () => { option(root, 'Alex').props.onPress(); });
  assert.deepEqual(services.selections, []);
  await renderer.act(async () => { option(root, 'Sam').props.onPress(); });
  assert.deepEqual(services.selections, ['sam']);
  assert.ok(button(root, 'Switch profile'));
  assert.match(text(root), /Sam/);
  await renderer.act(async () => { button(root, 'Switch profile').props.onPress(); });
  assert.equal(option(root, 'Sam').props.accessibilityState.checked, true);
  await renderer.act(async () => { root.unmount(); });
});

test('switcher blocks duplicate selections and closing while a switch is saving', async () => {
  const { services, Screen } = harness();
  let finish;
  services.select = id => {
    services.selections.push(id);
    return new Promise(resolve => { finish = () => { services.state = { status: 'ready', child: sam }; resolve(); }; });
  };
  const root = await render(Screen);
  await renderer.act(async () => { button(root, 'Switch profile').props.onPress(); });
  await renderer.act(async () => { option(root, 'Sam').props.onPress(); option(root, 'Sam').props.onPress(); });
  assert.deepEqual(services.selections, ['sam']);
  assert.equal(button(root, 'Cancel').props.disabled, true);
  assert.ok(root.root.findAllByType('Pressable').every(node => node.props.disabled));
  await renderer.act(async () => { finish(); });
  assert.ok(button(root, 'Switch profile'));
  await renderer.act(async () => { root.unmount(); });
});

test('failed loading can be retried and failed switching preserves the active selection', async () => {
  const { services, Screen } = harness();
  services.list = async () => { throw new Error('Offline'); };
  const root = await render(Screen);
  await renderer.act(async () => { button(root, 'Switch profile').props.onPress(); });
  assert.match(text(root), /could not load your child profiles/);
  services.list = async () => services.profiles;
  await renderer.act(async () => { button(root, 'Retry profiles').props.onPress(); });
  services.select = async () => { throw new Error('Permission denied'); };
  await renderer.act(async () => { option(root, 'Sam').props.onPress(); });
  assert.equal(option(root, 'Alex').props.accessibilityState.checked, true);
  assert.equal(option(root, 'Sam').props.disabled, false);
  assert.match(text(root), /could not switch profiles/);
  await renderer.act(async () => { button(root, 'Cancel').props.onPress(); });
  assert.ok(button(root, 'Switch profile'));
  await renderer.act(async () => { root.unmount(); });
});

test('duplicate profile names remain distinguishable and empty lists explain their state', async () => {
  const { services, Screen } = harness();
  services.profiles = [{ ...alex, displayName: 'Child profile' }, { ...sam, displayName: 'Child profile' }];
  const root = await render(Screen);
  await renderer.act(async () => { button(root, 'Switch profile').props.onPress(); });
  assert.ok(option(root, 'Child profile (alex)'));
  assert.ok(option(root, 'Child profile (sam)'));
  await renderer.act(async () => { button(root, 'Cancel').props.onPress(); });
  services.profiles = [];
  await renderer.act(async () => { button(root, 'Switch profile').props.onPress(); });
  assert.match(text(root), /No saved child profiles/);
  await renderer.act(async () => { root.unmount(); });
});

test('one saved profile is explained and cancelling a pending list ignores its late result', async () => {
  const { services, Screen } = harness();
  services.profiles = [alex];
  const root = await render(Screen);
  await renderer.act(async () => { button(root, 'Switch profile').props.onPress(); });
  assert.match(text(root), /only saved child profile/);
  await renderer.act(async () => { button(root, 'Cancel').props.onPress(); });
  let finish;
  services.list = () => new Promise(resolve => { finish = resolve; });
  await renderer.act(async () => { button(root, 'Switch profile').props.onPress(); });
  await renderer.act(async () => { button(root, 'Cancel').props.onPress(); });
  await renderer.act(async () => { finish([sam]); });
  assert.ok(button(root, 'Switch profile'));
  assert.equal(root.root.findAllByType('Pressable').length, 0);
  assert.deepEqual(services.selections, []);
  await renderer.act(async () => { root.unmount(); });
});

function nameInput(root) { return root.root.findByType('Input'); }

test('current profile can be renamed, updates the active name and list, and cancel makes no changes', async () => {
  const { services, Screen } = harness();
  const root = await render(Screen);
  await renderer.act(async () => { button(root, 'Rename profile').props.onPress(); });
  assert.equal(nameInput(root).props.value, 'Alex');
  await renderer.act(async () => { nameInput(root).props.onChangeText('  Alex Junior  '); });
  await renderer.act(async () => { button(root, 'Save name').props.onPress(); });
  assert.deepEqual(services.renames, [{ id: 'alex', name: 'Alex Junior' }]);
  assert.equal(services.refreshes, 1);
  assert.match(text(root), /Alex Junior/);
  assert.match(text(root), /Profile name saved/);
  await renderer.act(async () => { button(root, 'Switch profile').props.onPress(); });
  assert.equal(option(root, 'Alex Junior').props.accessibilityState.checked, true);
  await renderer.act(async () => { button(root, 'Rename profile').props.onPress(); });
  await renderer.act(async () => { nameInput(root).props.onChangeText('Discard this name'); });
  await renderer.act(async () => { button(root, 'Cancel').props.onPress(); });
  assert.equal(services.renames.length, 1);
  assert.equal(root.root.findAllByType('Input').length, 0);
  await renderer.act(async () => { root.unmount(); });
});

test('creating a named profile selects a new empty child and makes both profiles available to switch', async () => {
  const { services, Screen } = harness();
  const root = await render(Screen);
  await renderer.act(async () => { button(root, 'Create new profile').props.onPress(); });
  assert.equal(nameInput(root).props.value, '');
  await renderer.act(async () => { nameInput(root).props.onChangeText('  Taylor  '); });
  await renderer.act(async () => { button(root, 'Create profile').props.onPress(); });
  assert.deepEqual(services.creates, ['Taylor']);
  assert.equal(services.refreshes, 1);
  assert.equal(services.state.child.id, 'new-child');
  assert.deepEqual(services.state.child.questionnaire, {});
  assert.match(text(root), /Profile created and selected/);
  await renderer.act(async () => { button(root, 'Switch profile').props.onPress(); });
  assert.equal(option(root, 'Taylor').props.accessibilityState.checked, true);
  assert.equal(option(root, 'Alex').props.accessibilityState.checked, false);
  await renderer.act(async () => { root.unmount(); });
});

test('profile names are validated and failed creation keeps the entered name for retry', async () => {
  const { services, Screen } = harness();
  services.state = { status: 'missing' };
  const root = await render(Screen);
  assert.equal(button(root, 'Rename profile'), undefined);
  await renderer.act(async () => { button(root, 'Create new profile').props.onPress(); });
  for (const invalid of ['   ', 'a'.repeat(121)]) {
    await renderer.act(async () => { nameInput(root).props.onChangeText(invalid); });
    await renderer.act(async () => { button(root, 'Create profile').props.onPress(); });
    assert.match(nameInput(root).props.error, /between 1 and 120 characters/);
    assert.deepEqual(services.creates, []);
  }
  const create = services.create;
  services.create = async () => { throw new Error('Offline'); };
  await renderer.act(async () => { nameInput(root).props.onChangeText('Taylor'); });
  await renderer.act(async () => { button(root, 'Create profile').props.onPress(); });
  assert.match(nameInput(root).props.error, /could not create the profile/);
  assert.equal(nameInput(root).props.value, 'Taylor');
  assert.equal(services.state.status, 'missing');
  services.create = create;
  await renderer.act(async () => { button(root, 'Create profile').props.onPress(); });
  assert.deepEqual(services.creates, ['Taylor']);
  await renderer.act(async () => { root.unmount(); });
});

test('failed rename keeps the old selection and entered name, and a changed active child closes the old editor', async () => {
  const { services, Screen } = harness();
  services.rename = async () => { throw new Error('Offline'); };
  const root = await render(Screen);
  await renderer.act(async () => { button(root, 'Rename profile').props.onPress(); });
  await renderer.act(async () => { nameInput(root).props.onChangeText('New name'); });
  await renderer.act(async () => { button(root, 'Save name').props.onPress(); });
  assert.match(nameInput(root).props.error, /could not save the profile name/);
  assert.equal(nameInput(root).props.value, 'New name');
  assert.equal(services.state.child.displayName, 'Alex');
  services.state = { status: 'ready', child: sam };
  await renderer.act(async () => { root.update(React.createElement(Screen)); });
  assert.equal(root.root.findAllByType('Input').length, 0);
  await renderer.act(async () => { button(root, 'Rename profile').props.onPress(); });
  assert.equal(nameInput(root).props.value, 'Sam');
  await renderer.act(async () => { root.unmount(); });
});

test('creating a profile blocks repeated submissions and switching until the save completes', async () => {
  const { services, Screen } = harness();
  let finish;
  services.create = name => {
    services.creates.push(name);
    return new Promise(resolve => { finish = resolve; });
  };
  const root = await render(Screen);
  await renderer.act(async () => { button(root, 'Create new profile').props.onPress(); });
  await renderer.act(async () => { nameInput(root).props.onChangeText('Taylor'); });
  await renderer.act(async () => { button(root, 'Create profile').props.onPress(); button(root, 'Create profile').props.onPress(); });
  assert.deepEqual(services.creates, ['Taylor']);
  assert.equal(button(root, 'Create profile').props.loading, true);
  assert.equal(button(root, 'Switch profile').props.disabled, true);
  assert.equal(button(root, 'Cancel').props.disabled, true);
  assert.equal(nameInput(root).props.editable, false);
  await renderer.act(async () => { finish('new-child'); });
  assert.equal(root.root.findAllByType('Input').length, 0);
  await renderer.act(async () => { root.unmount(); });
});
