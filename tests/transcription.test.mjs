import test from 'node:test';
import assert from 'node:assert/strict';
import { bundled, bundledManifest } from '../src/extensions/bundled.js';
import { validateManifest } from '../src/extensions/manifest.js';
import { canLoad } from '../src/extensions/policy.js';
import { createModuleCatalog } from '../src/extensions/catalog.js';

const id = 'org.perspectivevtt.transcription';
test('the recorder is a local GM-only capability with no SDK permissions', () => {
  const m = bundledManifest(id);
  assert.equal(m.name, 'Реплика');
  assert.equal(validateManifest({...m, name:'Транскрибация'}, m.manifestUrl).name, 'Реплика');
  assert.equal(m.icon, 'microphone');
  assert.equal(canLoad(m, {role:'player'}), false);
  assert.equal(canLoad(m, {role:'gm'}), true);
  assert.deepEqual(m.permissions, []);
  assert.throws(() => validateManifest({...m, entry:'https://example.com'}, 'https://example.com/m.json'));
  assert.equal(validateManifest({...m, audience:'everyone'}, m.manifestUrl).audience, 'gm');
});
test('a saved disabled module keeps its ID and uses the installed name', () => {
  const saved = { manifest: {...bundledManifest(id), name:'Транскрибация'}, enabled:false, grants:[] };
  globalThis.window = {};
  try {
    const catalog = createModuleCatalog(() => [saved]);
    assert.equal(catalog.entries().get(id).name, 'Реплика');
    assert.equal(saved.enabled, false);
  } finally { delete globalThis.window; }
});
test('mount is silent, open invokes only the fixed command and unmount prevents reopening', async () => {
  let calls = 0;
  globalThis.window = { perspectiveDesktop: {openTranscription(...args){assert.equal(args.length,0);calls++;}} };
  try {
    const controller = new AbortController();
    const mod = await bundled.get(id).load();
    const pane = mod.activate({signal:controller.signal,notify:assert.fail});
    assert.equal(calls,0);
    await pane.open();
    assert.equal(calls,1);
    controller.abort();
    await pane.open();
    assert.equal(calls,1);
  } finally {delete globalThis.window;}
});
