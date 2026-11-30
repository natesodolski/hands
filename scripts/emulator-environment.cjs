const fs = require('node:fs');
const path = require('node:path');

// Firebase Storage uses <os.tmpdir()>/firebase/storage/blobs and removes it on
// shutdown. Each invocation needs its own temp root, including concurrent tests.
function createEmulatorEnvironment(parent, environment = process.env) {
  fs.mkdirSync(parent, { recursive: true });
  const temp = fs.mkdtempSync(path.join(parent, 'run-'));
  return { ...environment, TEMP: temp, TMP: temp, TMPDIR: temp };
}

module.exports = { createEmulatorEnvironment };
