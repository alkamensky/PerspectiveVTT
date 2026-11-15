import test from 'node:test';
import assert from 'node:assert/strict';
import { clamp, wrapDegrees, wrapRadians, movementAxes, moveOnPlane, movementRamp } from '../src/cameraMath.js';

test('movement smoothly reaches a fixed speed and integrates equally at different frame rates', () => {
  function travel(fps) {
    let elapsed = 0, distance = 0;
    for (let frame = 0; frame < fps * 2; frame++) {
      const result = movementRamp(elapsed, 1 / fps);
      elapsed = result.elapsed; distance += result.step * 15;
    }
    return distance;
  }
  assert.ok(movementRamp(0, .01).step < .001);
  assert.ok(Math.abs(movementRamp(.3, .1).step - .1) < 1e-10);
  assert.ok(Math.abs(travel(30) - travel(144)) < 1e-9);
  assert.ok(Math.abs(travel(60) - 27.75) < 1e-9);
});

test('normalizes model headings to a complete turn', () => {
  assert.equal(wrapDegrees(390), 30);
  assert.equal(wrapDegrees(-15), 345);
  assert.equal(wrapDegrees(720), 0);
});

test('normalizes yaw across the -180/180 discontinuity', () => {
  assert.ok(Math.abs(wrapRadians(3 * Math.PI) - Math.PI) < 1e-10);
  assert.ok(Math.abs(wrapRadians(-3 * Math.PI) + Math.PI) < 1e-10);
});

test('moves a spectator forward along +Z at zero yaw', () => {
  assert.deepEqual(moveOnPlane(0, 0, 0, 1, 0, 2), { x: 0, z: 2 });
});

test('moves along +X after a 90 degree turn', () => {
  const next = moveOnPlane(1, 2, Math.PI / 2, 1, 0, 3);
  assert.ok(Math.abs(next.x - 4) < 1e-10);
  assert.ok(Math.abs(next.z - 2) < 1e-10);
});

test('right strafing is perpendicular to forward', () => {
  const next = moveOnPlane(0, 0, 0, 0, 1, 2);
  assert.deepEqual(next, { x: 2, z: 0 });
});

test('diagonal movement is speed normalized', () => {
  const dir = movementAxes(new Set(['KeyW', 'KeyD']));
  assert.ok(Math.abs(Math.hypot(dir.forward, dir.right) - 1) < 1e-10);
  assert.ok(Math.abs(dir.forward - dir.right) < 1e-10);
});

test('opposing movement keys cancel each other', () => {
  assert.deepEqual(movementAxes(new Set(['KeyW', 'KeyS'])), { forward: 0, right: 0 });
});

test('clamps pitch, movement speed and scene bounds', () => {
  assert.equal(clamp(99, -1, 1), 1);
  assert.equal(clamp(-99, -1, 1), -1);
});
