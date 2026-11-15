import test from 'node:test';
import assert from 'node:assert/strict';
import { modelFit, normalizeModelSize } from '../src/core/modelSize.js';

test('grid-relative sizing produces exact height, width or depth with uniform proportions', () => {
  const bounds = { min: { x: -20, y: -5, z: -10 }, max: { x: 20, y: 95, z: 10 } };
  for (const [axis, native] of [['height', 100], ['width', 40], ['depth', 20]]) {
    assert.equal(modelFit(bounds, { axis, value: 3 }) * native, 3);
    assert.ok(Math.abs(modelFit(bounds, { axis, value: 3 }) / modelFit(bounds, { axis, value: 1 }) - 3) < 1e-10);
  }
  assert.equal(normalizeModelSize(null), null);
  assert.equal(normalizeModelSize({ value: -1 }).value, .1);
  assert.equal(normalizeModelSize({ value: 100 }).value, 50);
});

test('legacy fitting is preserved and flat models cannot cause infinite scales', () => {
  const bounds = { min: { x: -1, y: 0, z: -1 }, max: { x: 1, y: 0, z: 1 } };
  assert.equal(modelFit(bounds, null), .65);
  assert.equal(modelFit(bounds, { axis: 'height', value: 3 }), 1.5);
  assert.ok(Number.isFinite(modelFit({ min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 } }, { value: 3 })));
});
