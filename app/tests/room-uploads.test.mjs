import test from 'node:test';
import assert from 'node:assert/strict';
import { makeScene, makeFigure } from '../src/core/project.js';
import { createMaterialUploader as create } from '../src/network/uploads.js';
function connection(ids) {
  const scene = makeScene('Upload'); scene.figures = ids.map(id => makeFigure('glb', id, { x: 0, z: 0 }, id));
  return { connected: true, session: { role: 'gm' }, canonical: { version: 1, activeId: scene.id, scenes: [scene] }, catalog: [], base: 'http://localhost:5180', id: 'room', token: 'test' };
}
const asset = async id => ({ name: id + '.glb', kind: 'figure', blob: new Blob([id]) });

test('materials added during an upload are sent without a second user action', async t => {
  const previous = globalThis.fetch; t.after(() => { globalThis.fetch = previous; });
  let current = connection(['first']), release; const posted = [];
  globalThis.fetch = async url => { const id = url.split('/').at(-1); posted.push(id); if (id === 'first') await new Promise(resolve => { release = resolve; }); return { ok: true }; };
  const queue = create({ getConnection: () => current, readAsset: asset, onStatus() {}, onError: error => assert.fail(error.message) });
  t.after(() => queue.dispose());
  const work = queue.request();
  while (!release) await new Promise(resolve => setImmediate(resolve));
  current.canonical = connection(['second']).canonical;
  queue.request(); release(); await work;
  assert.deepEqual(posted, ['first', 'second']);
});

test('one failed material does not block other files and can be retried', async t => {
  const previous = globalThis.fetch; t.after(() => { globalThis.fetch = previous; });
  const current = connection(['bad', 'good']), posted = [], errors = []; let fail = true;
  globalThis.fetch = async url => { const id = url.split('/').at(-1); posted.push(id); return { ok: !(fail && id === 'bad'), json: async () => ({ error: 'File rejected' }) }; };
  const queue = create({ getConnection: () => current, readAsset: asset, onStatus() {}, onError: error => errors.push(error.message) });
  t.after(() => queue.dispose());
  await queue.request();
  assert.deepEqual(posted, ['bad', 'good']); assert.deepEqual(errors, ['File rejected']);
  fail = false; await queue.request();
  assert.deepEqual(posted, ['bad', 'good', 'bad']);
});
