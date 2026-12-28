import test from 'node:test';
import assert from 'node:assert/strict';
import { deliverMap, deliverModel, needsCopy, modelLimit } from '../src/network/model-delivery.js';

const MiB = 1024 ** 2;
const model = { name: 'Test.GLB', kind: 'figure', blob: new Blob([new Uint8Array(10 * MiB)]) };

test('only maps use WebP and the original stays intact even if encoding fails', async () => {
  const map = { kind: 'image', name: 'Deck.PNG', blob: new Blob([new Uint8Array(MiB)]) };
  const copy = new Blob(['smaller'], { type: 'image/webp' });
  for (const mode of ['lossless', 'quality']) {
    const result = await deliverMap(map, mode, async () => copy);
    assert.equal(result.blob, copy);
    assert.equal(result.name, 'Deck.webp');
  }
  for (const fallback of [async () => null, async () => new Blob(['not WebP']), async () => map.blob.slice(0, MiB, 'image/webp'), async () => { throw Error('encoder'); }]) {
    assert.deepEqual(await deliverMap(map, 'lossless', fallback), { blob: map.blob });
  }
  for (const candidate of [{ ...map, kind: 'figure' }, { ...map, name: 'test.jpg' }, { ...map, blob: new Blob(['tiny']) }]) {
    assert.equal((await deliverMap(candidate, 'quality', async () => copy)).blob, candidate.blob);
  }
  assert.equal((await deliverMap(map, 'original', async () => copy)).blob, map.blob);
  assert.equal(map.name, 'Deck.PNG');
  assert.equal(map.blob.size, MiB);
});

test('economy mode keeps small models, ZIPs, images and explicit originals untouched', async () => {
  for (const asset of [{ ...model, name: 'test.png' }, { ...model, name: 'test.zip', kind: 'scene' }, { ...model, kind: 'texture' }, { ...model, blob: new Blob(['small']) }]) {
    const result = await deliverModel(asset, false, assert.fail);
    assert.equal(result.blob, asset.blob);
  }
  assert.equal((await deliverModel(model, true, assert.fail)).blob, model.blob);
  assert.equal(needsCopy({ ...model, size: model.blob.size }), true);
  assert.equal(needsCopy({ ...model, size: model.blob.size, delivery: 'original' }), false);
  assert.equal(needsCopy({ ...model, size: model.blob.size, delivery: 'compact' }), false);
});

test('missing or oversized copy never silently sends a large original', async () => {
  const blob = new Blob(['copy']);
  const result = await deliverModel(model, false, async () => blob);
  assert.equal(result.blob, blob);
  assert.equal(result.sourceSize, model.blob.size);
  assert.equal(result.delivery, 'compact');
  for (const reduce of [async () => null, async () => model.blob, async () => { throw Error('worker'); }]) {
    const fallback = await deliverModel(model, false, reduce);
    assert.equal(fallback.delivery, 'placeholder');
    assert.equal(fallback.blob.size, 0);
  }
  assert.equal(modelLimit('figure'), 8 * MiB);
  assert.equal(modelLimit('prop'), modelLimit('figure'));
  assert.ok(modelLimit('map') > modelLimit('figure'));
});
