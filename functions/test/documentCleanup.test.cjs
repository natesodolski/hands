const assert = require('node:assert/strict');
const { test } = require('node:test');
const { configuration } = require('../scripts/cleanup.cjs');

const firebase = { emulators: { firestore: { port: 8080 }, storage: { port: 9199 },
  auth: { port: 9099 }, functions: { port: 5001 } } };

test('cleanup defaults to dry-run and refuses production configuration', () => {
  assert.equal(configuration([], {}, firebase), false);
  assert.equal(configuration(['--execute'], {}, firebase), true);
  assert.throws(() => configuration([], { GCLOUD_PROJECT: 'hands-8adf2' }, firebase));
  assert.throws(() => configuration([], { FIREBASE_CONFIG: '{"projectId":"hands-8adf2"}' }, firebase));
  assert.throws(() => configuration([], { FIRESTORE_EMULATOR_HOST: 'production.example:8080' }, firebase));
  assert.throws(() => configuration([], { FIREBASE_STORAGE_EMULATOR_HOST: 'production.example:9199' }, firebase));
  assert.throws(() => configuration([], {}, { emulators: {} }));
  assert.throws(() => configuration(['--project=hands-8adf2'], {}, firebase));
});

test('development retention overrides are bounded and tombstones exceed the event window', () => {
  const modulePath = require.resolve('../lib/documentCleanup');
  const cached = require.cache[modulePath];
  const original = { ...process.env };
  const load = overrides => {
    Object.assign(process.env, overrides);
    delete require.cache[modulePath];
    return require(modulePath).RETENTION;
  };
  try {
    assert.equal(load({ HANDS_ABANDONED_UPLOAD_HOURS: '12' }).abandonedUploadMs, 12 * 60 * 60 * 1000);
    assert.throws(() => load({ HANDS_DOCUMENT_TOMBSTONE_DAYS: '7' }));
    process.env.HANDS_DOCUMENT_TOMBSTONE_DAYS = '30';
    assert.throws(() => load({ HANDS_DOCUMENT_CLEANUP_BATCH_SIZE: '0' }));
  } finally {
    for (const name of ['HANDS_ABANDONED_UPLOAD_HOURS', 'HANDS_DOCUMENT_TOMBSTONE_DAYS', 'HANDS_DOCUMENT_CLEANUP_BATCH_SIZE']) {
      if (original[name] === undefined) delete process.env[name];
      else process.env[name] = original[name];
    }
    delete require.cache[modulePath];
    if (cached) require.cache[modulePath] = cached;
  }
});
