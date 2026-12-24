import test from 'node:test';
import assert from 'node:assert/strict';
import { bundledManifest } from '../src/extensions/bundled.js';
import { validateManifest } from '../src/extensions/manifest.js';
import { backup, readBackup } from '../src/extensions/archive/storage.js';
import { captureFrame, pixelPoint, selectionRect } from '../src/extensions/archive/capture.js';

test('a loading or failed embedded scene never falls back to the hidden board', async () => {
  const { signal } = new AbortController();
  const surface = { active: true, frame: null };
  await assert.rejects(captureFrame(null, surface, signal), /загрузится/);
  surface.frame = {};
  surface.readFrame = async () => { throw new Error('Нет кадра'); };
  await assert.rejects(captureFrame(null, surface, signal), /Нет кадра/);
});

test('changing scene or disabling the module discards the pending bitmap', async () => {
  for (const disable of [false, true]) {
    const controller = new AbortController();
    let closed = 0;
    const surface = {
      active: true, frame: {},
      async readFrame(signal) {
        assert.equal(signal, controller.signal);
        if (disable) controller.abort();
        else this.frame = {};
        return { close() { closed++; } };
      },
    };
    await assert.rejects(captureFrame(null, surface, controller.signal), disable ? { name: 'AbortError' } : /сменилась/);
    assert.equal(closed, 1);
  }
});

test('only the registered local archive can use the built-in ID and entry', () => {
  const local = bundledManifest('org.perspectivevtt.archive');
  assert.deepEqual(validateManifest({ ...local, name: 'Altered', permissions: ['scene.write'] }, local.manifestUrl), local);
  assert.throws(() => validateManifest(local, 'https://example.org/manifest.json'));
  assert.throws(() => validateManifest({ ...local, entry: 'https://example.org/run.js' }, local.manifestUrl));
  assert.throws(() => validateManifest({ ...local, id: 'org.unknown' }, local.manifestUrl));
});

test('selection uses native pixels for reverse drags and clamps a pointer outside the canvas', () => {
  const canvas = { width: 1200, height: 900, getBoundingClientRect: () => ({ left: 80, top: 75, width: 600, height: 450 }) };
  const a = pixelPoint(canvas, { clientX: 630, clientY: 600 });
  const b = pixelPoint(canvas, { clientX: 10, clientY: 125 });
  assert.deepEqual(selectionRect(a, b), { x: 0, y: 100, width: 1100, height: 800 });
  assert.deepEqual(selectionRect(a, b), selectionRect(b, a));
  const full = { ...canvas, getBoundingClientRect: () => ({ left: 0, top: 0, width: 1200, height: 900 }) };
  const point = x => pixelPoint(full, { clientX: x, clientY: 0 });
  assert.equal(selectionRect(point(920), point(280)).width, 640);
});

const image = new Blob([Buffer.from('89504e470d0a1a0a0000000d494844520000000100000001', 'hex')], { type: 'image/png' });
const shot = { id: 'c'.repeat(32), title: 'Вход в грот', created: 12345, image };

test('backup preserves UTF-8 titles, timestamps and separate PNG byte ranges', async () => {
  const shots = [shot, { ...shot, id: 'd'.repeat(32), title: '📜 Поход', image: new Blob([image, 'xyz'], { type: 'image/png' }) }];
  const restored = await readBackup(backup(shots));
  assert.equal(restored.length, shots.length);
  for (const [i, { image, ...meta }] of restored.entries()) {
    assert.deepEqual({ ...meta, image: await image.arrayBuffer() }, { ...shots[i], image: await shots[i].image.arrayBuffer() });
  }
});

test('bad metadata, duplicate records, invalid headers, trailing or missing bytes reject the whole backup', async () => {
  const valid = backup([shot]);
  for (const input of [
    new Blob(['{}']), backup([shot, shot]), backup([{ ...shot, id: 'broken' }]),
    backup([{ ...shot, title: '<'.repeat(101) }]), backup([{ ...shot, image: new Blob(['x'.repeat(100)]) }]),
    valid.slice(0, -1), new Blob([valid, 'x']),
  ]) await assert.rejects(readBackup(input), /Файл архива/);
})
