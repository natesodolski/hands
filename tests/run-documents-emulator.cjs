/* global __dirname */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createEmulatorEnvironment } = require('../scripts/emulator-environment.cjs');
const rulesOnly = process.argv[2] === '--rules';
const root = path.resolve(__dirname, '..');
const auditFile = path.join(root, '.test-ai-provider.log');
const localEnv = path.join(root, 'functions/.env.local');
if (fs.existsSync(localEnv) && /^AI_MODE\s*=\s*(?!mock\s*$).+/m.test(fs.readFileSync(localEnv, 'utf8'))) {
  throw new Error('Set AI_MODE=mock in functions/.env.local before running this test.');
}
fs.writeFileSync(auditFile, '');
const guard = path.join(__dirname, 'no-external-ai.cjs').replaceAll('\\', '/');
const emulatorEnvironment = createEmulatorEnvironment(path.join(root, '.test-tools/emulator-tmp'));
const result = spawnSync(process.execPath, [process.env.npm_execpath, 'exec', '--cache', '.npm-cache',
  '--yes', '--package', 'firebase-tools@15.37.0', '--', 'firebase', 'emulators:exec',
  '--config', 'firebase.test.json', '--project', 'demo-hands', '--only', rulesOnly ? 'firestore,storage' : 'auth,firestore,functions,storage',
  rulesOnly ? 'node tests/firestore.rules.test.cjs && node tests/storage.rules.test.cjs' : 'node tests/documents.integration.cjs'], {
  cwd: root, stdio: 'inherit', env: { ...emulatorEnvironment, AI_MODE: 'mock', GCLOUD_PROJECT: 'demo-hands',
    HANDS_EMULATOR_TESTS: 'true',
    HANDS_AI_AUDIT_FILE: auditFile, NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --require "${guard}"` },
});
const events = fs.readFileSync(auditFile, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
if (!rulesOnly && (!events.some(item => item.event === 'sdk-guard-installed') || events.some(item => item.event === 'provider-call'))) {
  console.error('Provider assertion failed: guard must run and provider calls must stay at zero.');
  process.exitCode = 1;
} else {
  if (!rulesOnly) console.log('Provider guard: installed; external AI calls = 0.');
  process.exitCode = result.status ?? 1;
}
