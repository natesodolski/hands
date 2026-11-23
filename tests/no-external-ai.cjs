// Loaded in the CLI, test, and Functions emulator processes by NODE_OPTIONS.
// Fail before the SDK can construct a provider client; also block non-local HTTP.
const fs = require('node:fs');
const Module = require('node:module');
const audit = event => fs.appendFileSync(process.env.HANDS_AI_AUDIT_FILE,
  JSON.stringify({ event, pid: process.pid }) + '\n');
const block = () => { audit('provider-call'); throw new Error('External AI is forbidden in this test'); };
const load = Module._load;
Module._load = function(name, ...args) {
  const loaded = load.call(this, name, ...args);
  if (name !== 'openai') return loaded;
  audit('sdk-guard-installed');
  const guarded = new Proxy(loaded, {
    construct: block,
    apply: block,
    get: (target, key) => key === 'default' || key === 'OpenAI' ? guarded : Reflect.get(target, key),
  });
  return guarded;
};
// Only enforce the network boundary in Functions workers. The CLI can download
// emulator binaries, but application code can reach only the local emulators.
if (process.env.FUNCTIONS_EMULATOR === 'true') {
  const check = value => {
    const host = typeof value === 'string' || value instanceof URL ? new URL(value).hostname :
      value?.hostname || value?.host || 'localhost';
    if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)) block();
  };
  for (const protocol of ['node:http', 'node:https']) {
    const transport = require(protocol);
    for (const method of ['request', 'get']) {
      const original = transport[method];
      transport[method] = function(value, ...args) { check(value); return original.call(this, value, ...args); };
    }
  }
  const fetch = globalThis.fetch;
  globalThis.fetch = (value, options) => { check(value instanceof Request ? value.url : value); return fetch(value, options); };
}
