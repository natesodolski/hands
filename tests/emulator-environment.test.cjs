/* global __dirname */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');
const { createEmulatorEnvironment } = require('../scripts/emulator-environment.cjs');

test('stopping a second emulator cannot remove the first run\'s storage blobs', () => {
  const parent = path.resolve(__dirname, '../.test-tools/emulator-environment');
  const first = createEmulatorEnvironment(parent);
  const second = createEmulatorEnvironment(parent);
  const blobDirectory = environment => {
    const output = path.join(environment.TEMP, 'blob-path.txt');
    const result = spawnSync(process.execPath, ['-e', `
      const fs = require('node:fs');
      const path = require('node:path');
      const blobs = path.join(require('node:os').tmpdir(), 'firebase/storage/blobs');
      fs.mkdirSync(blobs, { recursive: true });
      fs.writeFileSync(path.join(blobs, 'fictional.pdf'), '%PDF-1.4 fictional');
      fs.writeFileSync(process.argv[1], blobs);
    `, output], { env: environment, stdio: 'inherit' });
    assert.equal(result.status, 0, result.error?.message);
    return fs.readFileSync(output, 'utf8');
  };
  const firstBlobs = blobDirectory(first);
  const secondBlobs = blobDirectory(second);
  // Verify the resolved paths before removing only the directories from this test.
  for (const [environment, blobs] of [[first, firstBlobs], [second, secondBlobs]]) {
    assert.equal(environment.TEMP, environment.TMP);
    assert.equal(environment.TEMP, environment.TMPDIR);
    assert.equal(path.dirname(environment.TEMP), parent);
    assert.equal(blobs, path.join(environment.TEMP, 'firebase/storage/blobs'));
  }
  assert.notEqual(firstBlobs, secondBlobs);
  try {
    fs.rmSync(secondBlobs, { recursive: true });
    assert.equal(fs.readFileSync(path.join(firstBlobs, 'fictional.pdf'), 'utf8'), '%PDF-1.4 fictional');
    assert.equal(first.PATH, process.env.PATH);
  } finally {
    for (const environment of [first, second]) fs.rmSync(environment.TEMP, { recursive: true, force: true });
  }
});
