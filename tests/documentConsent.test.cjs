const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

const file = path.resolve(process.cwd(), 'firebase/documentConsent.ts');
const compiled = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const instance = new Module(file, module);
instance._compile(compiled, file);
const { validUploadPolicy, uploadNotice } = instance.exports;

test('upload notice describes only the actual local PDF processing mode', () => {
  const policy = { consentVersion: 3, processingMode: 'local-only', storage: 'Firebase development emulators' };
  const notice = uploadNotice('fictional.pdf', 'Child A', policy);
  assert.match(notice, /fictional\.pdf will be uploaded for Child A/);
  assert.match(notice, /Firebase development emulators/);
  assert.match(notice, /does not send its content to an external AI provider/);
  assert.match(notice, /chat messages.*remain/);
  assert.match(notice, /emulator exports.*not erased/i);
  assert.match(notice, /not diagnosis or emergency services/);
  assert.doesNotMatch(notice, /HIPAA compliant|never leaves the device|zero retention/i);
});

test('unknown or future external processing requires a new consent policy', () => {
  assert.equal(validUploadPolicy({ consentVersion: 3, processingMode: 'external-ai', storage: 'Firebase development emulators' }), false);
  assert.throws(() => uploadNotice('fictional.pdf', 'Child A', { consentVersion: 3,
    processingMode: 'external-ai', storage: 'Firebase development emulators' }));
});
