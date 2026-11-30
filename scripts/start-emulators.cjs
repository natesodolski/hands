/* global __dirname */
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createEmulatorEnvironment } = require('./emulator-environment.cjs');

const root = path.resolve(__dirname, '..');
if (!process.env.npm_execpath) throw new Error('Start the emulators with npm run emulators.');
const result = spawnSync(process.execPath, [process.env.npm_execpath, 'exec', '--cache', '.npm-cache',
  '--yes', '--package', 'firebase-tools@15.37.0', '--', 'firebase', 'emulators:start',
  '--project', 'demo-hands', '--only', 'auth,firestore,functions,storage', ...process.argv.slice(2)], {
  cwd: root,
  stdio: 'inherit',
  env: createEmulatorEnvironment(path.join(root, '.firebase-emulator-tmp')),
});
if (result.error) console.error(result.error.message);
process.exitCode = result.status ?? 1;
