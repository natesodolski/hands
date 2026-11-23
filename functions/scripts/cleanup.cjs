// Local-only retention worker. Never accepts a project, host, or bucket from arguments.
const fs = require('node:fs');
const path = require('node:path');
const { initializeApp, deleteApp } = require('firebase-admin/app');
const { getFirestore, FieldPath } = require('firebase-admin/firestore');
const { getStorage } = require('firebase-admin/storage');
const { RETENTION, retentionEligible, requestDocumentDeletion, runDocumentCleanup,
  pruneCompletedTombstone } = require('../lib/documentCleanup');

function configuration(argv, env, firebase) {
  if (argv.some(arg => arg !== '--execute')) throw new Error('Only --execute is supported. Omit it for dry-run.');
  const ports = firebase.emulators || {};
  const expected = env.HANDS_EMULATOR_TESTS === 'true' ? [18080, 19199, 19099, 15001] : [8080, 9199, 9099, 5001];
  if (ports.firestore?.port !== expected[0] || ports.storage?.port !== expected[1] ||
      ports.auth?.port !== expected[2] || ports.functions?.port !== expected[3]) throw new Error('Required emulator ports are not configured.');
  for (const key of ['GCLOUD_PROJECT', 'GCP_PROJECT', 'GOOGLE_CLOUD_PROJECT']) {
    if (env[key] && env[key] !== 'demo-hands') throw new Error('Refusing a non-demo project.');
  }
  if (env.FIREBASE_CONFIG) {
    let config;
    try { config = JSON.parse(env.FIREBASE_CONFIG); } catch { throw new Error('Refusing unknown Firebase configuration.'); }
    if (config.projectId !== 'demo-hands' ||
        (config.storageBucket && config.storageBucket !== 'demo-hands.appspot.com'))
      throw new Error('Refusing production configuration.');
  }
  for (const [key, expected] of [['FIRESTORE_EMULATOR_HOST', ports.firestore.port], ['FIREBASE_STORAGE_EMULATOR_HOST', ports.storage.port]]) {
    if (env[key] && ![`127.0.0.1:${expected}`, `localhost:${expected}`].includes(env[key]))
      throw new Error(`Refusing non-local ${key}.`);
  }
  return argv.includes('--execute');
}

async function probe(port) {
  const response = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(2000) });
  if (!response) throw new Error('Emulator unavailable.');
}

async function main() {
  const configFile = process.env.HANDS_EMULATOR_TESTS === 'true' ? '../../firebase.test.json' : '../../firebase.json';
  const firebase = JSON.parse(fs.readFileSync(path.resolve(__dirname, configFile), 'utf8'));
  const execute = configuration(process.argv.slice(2), process.env, firebase);
  await Promise.all([probe(firebase.emulators.firestore.port), probe(firebase.emulators.storage.port)]);
  process.env.GCLOUD_PROJECT = 'demo-hands';
  process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${firebase.emulators.firestore.port}`;
  process.env.FIREBASE_STORAGE_EMULATOR_HOST = `127.0.0.1:${firebase.emulators.storage.port}`;
  const app = initializeApp({ projectId: 'demo-hands', storageBucket: 'demo-hands.appspot.com' });
  const db = getFirestore(app);
  const bucket = getStorage(app).bucket('demo-hands.appspot.com');
  const summary = { mode: execute ? 'execute' : 'dry-run', eligible: 0, pending: 0,
    completed: 0, stillPending: 0, tombstonesEligible: 0, tombstonesPruned: 0 };
  const nowMs = Date.now();
  try {
    let cursor;
    for (;;) {
      let query = db.collectionGroup('documents').orderBy(FieldPath.documentId()).limit(RETENTION.batchSize);
      if (cursor) query = query.startAfter(cursor);
      const page = await query.get();
      if (page.empty) break;
      for (const snap of page.docs) {
        const parts = snap.ref.path.split('/');
        if (parts.length !== 6 || parts[0] !== 'users' || parts[2] !== 'children' || parts[4] !== 'documents') continue;
        if (!retentionEligible(snap.data(), nowMs)) continue;
        summary.eligible++;
        if (!execute) continue;
        const identity = { uid: parts[1], childId: parts[3], documentId: parts[5] };
        if (await requestDocumentDeletion(db, identity, 'retention', nowMs) === 'pending') {
          const result = await runDocumentCleanup(db, bucket, identity);
          summary[result.status === 'completed' ? 'completed' : 'stillPending']++;
        }
      }
      cursor = page.docs.at(-1);
      if (page.size < RETENTION.batchSize) break;
    }
    cursor = undefined;
    for (;;) {
      let query = db.collectionGroup('documentDeletionJobs').orderBy(FieldPath.documentId()).limit(RETENTION.batchSize);
      if (cursor) query = query.startAfter(cursor);
      const page = await query.get();
      if (page.empty) break;
      for (const snap of page.docs) {
        const parts = snap.ref.path.split('/');
        if (parts.length !== 6 || parts[0] !== 'users' || parts[2] !== 'children' || parts[4] !== 'documentDeletionJobs') continue;
        const identity = { uid: parts[1], childId: parts[3], documentId: parts[5] };
        if (snap.get('status') === 'pending') {
          summary.pending++;
          if (execute) {
            const result = await runDocumentCleanup(db, bucket, identity);
            summary[result.status === 'completed' ? 'completed' : 'stillPending']++;
          }
        } else if (snap.get('status') === 'completed' && snap.get('completedAt') &&
          nowMs - snap.get('completedAt').toMillis() >= RETENTION.tombstoneMs) {
          summary.tombstonesEligible++;
          if (execute && await pruneCompletedTombstone(db, identity, nowMs)) summary.tombstonesPruned++;
        }
      }
      cursor = page.docs.at(-1);
      if (page.size < RETENTION.batchSize) break;
    }
  } finally { await deleteApp(app); }
  process.stdout.write(`${JSON.stringify(summary)}\n`);
}

if (require.main === module) main().catch(() => {
  process.stderr.write('Cleanup stopped: local emulator configuration or operation failed.\n');
  process.exitCode = 1;
});
module.exports = { configuration };
