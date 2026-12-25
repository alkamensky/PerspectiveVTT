import test from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from '../node_modules/three/examples/jsm/libs/fflate.module.js';
import { makeScene } from '../src/core/project.js';
import { assetReferences } from '../src/network/protocol.js';
import { validateProject, visibleProject, updateProject } from '../server/roomPolicy.mjs';

const config = { perspective: 'package', dimension: '2d', packageId: 'zip1', snap: false, showGrid: false };
const manifest = { sdkVersion: 1, title: 'Порт', dimension: '2d', entry: 'scene.js' };
const zip = (patch = {}, extra = {}, prefix = '', level = 6) => new Blob([zipSync({
  [prefix + 'scene.json']: strToU8(JSON.stringify({ ...manifest, ...patch })),
  [prefix + 'scene.js']: strToU8('document.body.append("ok")'),
  [prefix + 'art/pin.png']: new Uint8Array([9, 8, 7]), ...extra,
}, { level })]);

test('2D and 3D packages use only the active archive and its GM-controlled public state', () => {
  const scene = makeScene('Порт', config);
  scene.gameState = { light: true };
  const other = makeScene('Остров', { ...config, dimension: '3d', packageId: 'hidden' });
  const project = { version: 1, activeId: scene.id, scenes: [scene, other] };
  const visible = visibleProject(validateProject(project), 'player');
  assert.deepEqual([...assetReferences(visible)], ['zip1']);
  assert.deepEqual(visible.scenes[0].gameState, scene.gameState);
  assert.equal(visible.scenes.length, 1);
  const op = [{ scope: 'scene', sceneId: scene.id, patch: { gameState: { light: false } } }];
  assert.throws(() => updateProject(project, op, 'player'));
  assert.equal(updateProject(project, op, 'gm').scenes[0].gameState.light, false);
  for (const patch of [{ dimension: '4d' }, { packageId: '../zip' }, { packageId: null }]) {
    assert.throws(() => updateProject(project, [{ ...op[0], patch: { config: { ...scene.config, ...patch } } }], 'gm'));
  }
  scene.gameState = { x: 'a'.repeat(65536) };
  assert.throws(() => validateProject(project));
});

test('read compressed and stored Vite output with assets and an optional enclosing directory', async () => {
  const { readScenePackage } = await import('../src/scenes/archive.js');
  for (const [dimension, prefix, level] of [['2d', '', 6], ['3d', 'dist/', 0]]) {
    const pkg = await readScenePackage(zip({ dimension }, {}, prefix, level));
    assert.equal(pkg.manifest.title, 'Порт');
    assert.equal(pkg.manifest.dimension, dimension);
    assert.deepEqual([...new Uint8Array(await pkg.files.get('art/pin.png').arrayBuffer())], [9, 8, 7]);
    assert.equal(pkg.files.get('scene.js').type, 'text/javascript');
  }
});

test('invalid, oversized or ambiguous packages cannot be imported', async () => {
  const { readScenePackage } = await import('../src/scenes/archive.js');
  for (const item of [new Blob(['not a zip']), zip({ sdkVersion: 2 }), zip({ title: '' }), zip({ dimension: 'flat' }),
    zip({ entry: 'app.js' }), zip({}, { '../x': new Uint8Array() }), zip({}, { 'x\\y': new Uint8Array() }),
    zip({}, { 'SCENE.js': new Uint8Array() }), zip({}, { 'src/scene.json': new Uint8Array() }),
    zip({}, { 'b.exe': new Uint8Array() }), zip({ entry: 'https://other.invalid/app.js' })]) {
    await assert.rejects(readScenePackage(item));
  }
  const bytes = new Uint8Array(await zip({}, {}, '', 0).arrayBuffer());
  const view = new DataView(bytes.buffer);
  bytes[30 + view.getUint16(26, true) + view.getUint16(28, true)] ^= 1;
  await assert.rejects(readScenePackage(new Blob([bytes])), /CRC/);
  view.setUint32(view.getUint32(bytes.length - 6, true) + 24, 0x7fffffff, true);
  await assert.rejects(readScenePackage(new Blob([bytes])), /размер|лимит|МБ/i);
});
