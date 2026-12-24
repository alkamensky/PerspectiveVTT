import test from 'node:test';
import assert from 'node:assert/strict';
import { deliverModel, needsCopy, modelLimit } from '../src/network/model-delivery.js';

const MiB = 1024 ** 2;
const model = { name: 'Test.GLB', kind: 'figure', blob: new Blob([new Uint8Array(10 * MiB)]) };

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
