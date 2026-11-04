const assert = require('node:assert/strict');
const { test } = require('node:test');
const { buildQuestionnaireData, createOnboardingLoader, getAuthErrorMessage } = require('../.test-build/onboarding');
const { draftFromQuestionnaire } = require('../.test-build/questionnaireDraft');

function draft(overrides = {}) {
  return {
    childAge: ' 8 ', height: ' 120 cm ', weight: ' 25 kg ', diagnosisAge: ' 4 ', quirkyBehaviors: ' Rocking ', hygiene: ' Toothbrushing ',
    hasSensoryIssues: null, sensoryDetails: '', verbal: null, verbalDetails: '',
    medication: null, medicationDetails: '', behavior: null, behaviorDetails: '',
    medicalIssues: null, medicalIssuesDetails: '', sleepingPatterns: ' Wakes often ', ...overrides,
  };
}

test('questionnaire keeps explicit No answers and distinguishes them from unknown', () => {
  const no = buildQuestionnaireData(draft({ hasSensoryIssues: false, verbal: false, medication: false, behavior: false, medicalIssues: false }));
  const unknown = buildQuestionnaireData(draft());
  assert.equal(no.hasSensoryIssues, false);
  assert.match(no.sensoryDetails, /No sensory/);
  assert.match(no.verbal, /No verbal/);
  assert.match(no.medication, /No medication/);
  assert.match(no.behavior, /No emotional/);
  assert.match(no.medicalIssues, /Epilepsy: No/);
  assert.equal(unknown.hasSensoryIssues, null);
  assert.equal(unknown.sensoryDetails, null);
  assert.equal(unknown.medicalIssues, null);
});

test('questionnaire keeps epilepsy response and other medical details together', () => {
  const yes = buildQuestionnaireData(draft({ medicalIssues: true, medicalIssuesDetails: ' Migraines ' }));
  const no = buildQuestionnaireData(draft({ medicalIssues: false, medicalIssuesDetails: ' Migraines ' }));
  assert.equal(yes.hasEpilepsy, true);
  assert.match(yes.medicalIssues, /Epilepsy: Yes/);
  assert.match(yes.medicalIssues, /Migraines/);
  assert.match(no.medicalIssues, /Epilepsy: No/);
  assert.match(no.medicalIssues, /Migraines/);
});

test('questionnaire keeps plain-text answers and meaningful Yes without entered details', () => {
  const result = buildQuestionnaireData(draft({ verbal: true, medication: true, behavior: true, hasSensoryIssues: true }));
  assert.equal(result.childAge, '8');
  assert.equal(result.height, '120 cm');
  assert.equal(result.weight, '25 kg');
  assert.equal(result.diagnosisAge, '4');
  assert.equal(result.sleepingPatterns, 'Wakes often');
  assert.equal(result.quirkyBehaviors, 'Rocking');
  assert.equal(result.hygiene, 'Toothbrushing');
  const omittedMeasurements = buildQuestionnaireData(draft({ height: '', weight: '' }));
  assert.equal(omittedMeasurements.height, '');
  assert.equal(omittedMeasurements.weight, '');
  assert.match(result.sensoryDetails, /reported/);
  assert.match(result.verbal, /reported/);
  assert.match(result.medication, /reported/);
  assert.match(result.behavior, /reported/);
});

test('saved questionnaire answers can be reopened and saved without losing existing fields', () => {
  const original = buildQuestionnaireData(draft({
    hasSensoryIssues: true, sensoryDetails: ' Loud hand dryers ', verbal: false,
    medication: true, medicationDetails: ' Morning medicine ', behavior: true,
    behaviorDetails: ' Needs quiet time ', medicalIssues: false,
    medicalIssuesDetails: 'Migraines\nDiscussed with clinician',
  }));
  const restored = draftFromQuestionnaire(original);
  assert.equal(restored.hasSensoryIssues, true);
  assert.equal(restored.verbal, false);
  assert.equal(restored.medicalIssues, false);
  assert.equal(restored.medicalIssuesDetails, 'Migraines\nDiscussed with clinician');
  assert.deepEqual(buildQuestionnaireData(restored), original);
});

test('generated questionnaire fallback text stays out of editable detail fields', () => {
  const restored = draftFromQuestionnaire(buildQuestionnaireData(draft({
    hasSensoryIssues: true, verbal: true, medication: false, behavior: true,
  })));
  assert.equal(restored.sensoryDetails, '');
  assert.equal(restored.verbalDetails, '');
  assert.equal(restored.medicationDetails, '');
  assert.equal(restored.behaviorDetails, '');
});

test('a slow profile response from a previous account cannot replace the new session', async () => {
  let finishA;
  const states = [];
  const loader = createOnboardingLoader(user => user.uid === 'A'
    ? new Promise(resolve => { finishA = resolve; })
    : Promise.resolve({ childAge: '9' }), state => states.push(state));
  const first = loader.load({ uid: 'A' });
  await loader.load({ uid: 'B' });
  finishA({ childAge: '8' });
  await first;
  assert.equal(states.at(-1).user.uid, 'B');
  assert.equal(states.at(-1).status, 'ready');
});

test('a failed profile read shows recovery state rather than onboarding', async () => {
  const states = [];
  const loader = createOnboardingLoader(async () => { throw new Error('sensitive backend failure'); }, state => states.push(state));
  await loader.load({ uid: 'A' });
  assert.equal(states.at(-1).status, 'error');
  assert.ok(!states.at(-1).message.includes('sensitive backend failure'));
});

test('signout and disposal cancel stale profile responses', async () => {
  let finish;
  const states = [];
  const loader = createOnboardingLoader(() => new Promise(resolve => { finish = resolve; }), state => states.push(state));
  const first = loader.load({ uid: 'A' });
  await loader.load(null);
  finish({ childAge: '8' });
  await first;
  assert.equal(states.at(-1).status, 'signedOut');

  const second = loader.load({ uid: 'A' });
  loader.dispose();
  finish({ childAge: '8' });
  await second;
  assert.equal(states.at(-1).status, 'loading');
});

test('authentication errors are clear without exposing raw backend messages', () => {
  assert.match(getAuthErrorMessage({ code: 'auth/invalid-credential', message: 'internal token' }, 'login'), /incorrect/);
  assert.match(getAuthErrorMessage({ code: 'auth/network-request-failed' }, 'signup'), /connection/);
  assert.equal(getAuthErrorMessage({ code: 'auth/unknown', message: 'secret' }, 'logout').includes('secret'), false);
});
