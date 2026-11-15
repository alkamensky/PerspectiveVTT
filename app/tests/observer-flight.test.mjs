import test from 'node:test';
import assert from 'node:assert/strict';
import { moveSpectator, movementAxes } from '../src/cameraMath.js';

const origin = { x: 0, y: 5, z: 0 };
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} !== ${expected}`);

test('default spectator mode stays horizontal while looking up', () => {
  const p = moveSpectator(origin, 0, -Math.PI / 4, 1, 0, 0, 10);
  near(p.y, 5); near(p.z, 10); near(p.x, 0);
});

test('view-aligned W flies up when looking up', () => {
  const p = moveSpectator(origin, 0, -Math.PI / 4, 1, 0, 0, 10, 'look');
  near(p.y, 5 + Math.SQRT1_2 * 10); near(p.z, Math.SQRT1_2 * 10); near(p.x, 0);
});

test('view-aligned W descends when looking down', () => {
  const p = moveSpectator(origin, 0, Math.PI / 6, 1, 0, 0, 10, 'look');
  near(p.y, 0); near(p.z, Math.cos(Math.PI / 6) * 10);
});

test('view-aligned S moves backwards along sight', () => {
  const p = moveSpectator(origin, 0, -Math.PI / 6, -1, 0, 0, 5, 'look');
  near(p.y, 2.5); near(p.z, -Math.cos(Math.PI / 6) * 5);
});

test('strafe remains horizontal irrespective of camera pitch', () => {
  const p = moveSpectator(origin, Math.PI / 2, -Math.PI / 4, 0, 1, 0, 5, 'look');
  near(p.x, 0); near(p.z, -5); near(p.y, 5);
});

test('Q/E always change world height, including in view-aligned mode', () => {
  for (const mode of ['look', 'level']) {
    const up = moveSpectator(origin, 0.8, -1, 0, 0, 1, 4, mode);
    const down = moveSpectator(origin, 0.8, -1, 0, 0, -1, 4, mode);
    near(up.y, 9); near(down.y, 1);
  }
});

test('yaw rotates the camera-relative flight direction', () => {
  const p = moveSpectator(origin, Math.PI / 2, 0, 1, 0, 0, 3, 'look');
  near(p.x, 3); near(p.z, 0); near(p.y, 5);
});

test('diagonal flight uses normalized WASD movement in view mode', () => {
  const axes = movementAxes(new Set(['KeyW','KeyD']));
  const p = moveSpectator(origin, 0.2, -0.6, axes.forward, axes.right, 0, 10, 'look');
  near(Math.hypot(p.x, p.y - 5, p.z), 10);
});

test('a horizontal view gives identical movement in both modes', () => {
  const axes = movementAxes(new Set(['KeyW','KeyD']));
  assert.deepEqual(moveSpectator(origin, 0.8, 0, axes.forward, axes.right, 1, 5, 'level'),
    moveSpectator(origin, 0.8, 0, axes.forward, axes.right, 1, 5, 'look'));
});
