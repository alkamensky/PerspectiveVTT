import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlacement } from '../src/controllers/placement.js';
import { nearestCell } from '../src/grids.js';

function setup(load = async () => {}) {
  const entries = new Map(), saved = [], errors = [];
  const state = { active: { id: 'scene', config: { cols: 24, rows: 16, grid: 'square', snap: true } }, view: {
    pointFromClient: (x, z) => x >= 0 && z >= 0 ? { x: x / 10, z: z / 10, y: .2 } : null,
    async addItem(record) { entries.set(record.id, record); await load(); },
    updateItem(record) { entries.set(record.id, record); },
    removeItem(id) { entries.delete(id); }, select(id) { this.selectedId = id; },
  } };
  let saves = 0;
  const placement = createPlacement({ state, commands: { addFigure: record => saved.push(record) }, persist: () => saves++, notify: message => errors.push(message), activateAsset: async () => {} });
  return { placement, state, entries, saved, errors, saves: () => saves };
}
const asset = { kind: 'glb', id: 'model', name: 'Мех', origin: 'characters' };

test('dragging from library previews and commits a two-cell base at the footprint anchor', async () => {
  const { placement, entries, saved } = setup();
  placement.start({ ...asset, base: { enabled: true, shape: 'custom', grid: 'square', cells: [[0, 0], [1, 0]] } });
  placement.move(22, 12); await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual([...entries.values()][0].position, { x: 2, y: .2, z: 1.5 });
  assert.equal(await placement.finish(22, 12), true);
  assert.deepEqual(saved[0].position, { x: 2, y: .2, z: 1.5 });
});

test('drag preview follows snapped surface positions without changing project until drop', async () => {
  const context = setup(); const { placement, entries, saved, state } = context;
  placement.start(asset); placement.move(12, 23);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(entries.size, 1); assert.equal(saved.length, 0); assert.equal(context.saves(), 0);
  placement.move(47, 64);
  const cell = nearestCell(state.active.config, 4.7, 6.4);
  const point = { x: cell.x, z: cell.z, y: .2 };
  assert.deepEqual([...entries.values()][0].position, point);
  assert.equal(await placement.finish(47, 64), true);
  assert.equal(saved.length, 1); assert.equal(context.saves(), 1);
  assert.deepEqual(saved[0].position, point);
  assert.equal(saved[0].id, state.view.selectedId);
  assert.equal('placementPreview' in saved[0], false);
});

test('invalid surface hides preview and dropping outside does not use a default position', async () => {
  const { placement, entries, saved } = setup();
  placement.start(asset); placement.move(12, 23);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(placement.move(-1, 20), null);
  assert.equal([...entries.values()][0].visible, false);
  assert.equal([...entries.values()][0].placementPreview, true);
  assert.equal(await placement.finish(-1, 20), false);
  assert.equal(entries.size, 0); assert.equal(saved.length, 0);
});

test('cancel during model loading removes late preview and never persists it', async () => {
  let complete;
  const { placement, entries, saved } = setup(() => new Promise(resolve => { complete = resolve; }));
  placement.start(asset); placement.move(12, 23); placement.cancel(); complete();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(entries.size, 0); assert.equal(saved.length, 0);
});

test('drop waits for model loading and uses release position rather than initial hover', async () => {
  let complete;
  const { placement, saved, state } = setup(() => new Promise(resolve => { complete = resolve; }));
  state.active.config.snap = false;
  placement.start(asset); placement.move(12, 23);
  const dropping = placement.finish(47, 64);
  assert.equal(saved.length, 0); complete();
  assert.equal(await dropping, true);
  assert.deepEqual(saved[0].position, { x: 4.7, y: .2, z: 6.4 });
});

test('model loading failure and scene switch cannot commit a preview', async () => {
  const failed = setup(async () => { throw new Error('broken'); });
  failed.placement.start(asset);
  assert.equal(await failed.placement.finish(12, 23), false);
  assert.equal(failed.saved.length, 0); assert.equal(failed.entries.size, 0); assert.equal(failed.errors.length, 1);
  const changed = setup(); changed.placement.start(asset); changed.state.active.id = 'other';
  assert.equal(await changed.placement.finish(12, 23), false);
  assert.equal(changed.saved.length, 0);
});

test('hex-grid preview uses hex cell centres and cancelled load cannot affect next drag', async () => {
  let complete;
  let first = true;
  const { placement, state, entries, saved } = setup(() => {
    if (first) { first = false; return new Promise(resolve => { complete = resolve; }); }
  });
  state.active.config.grid = 'hex';
  placement.start(asset); placement.move(12, 23); placement.cancel();
  placement.start(asset); placement.move(47, 64);
  await new Promise(resolve => setImmediate(resolve));
  complete(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(entries.size, 1);
  assert.equal(await placement.finish(47, 64), true);
  const point = nearestCell(state.active.config, 4.7, 6.4);
  assert.deepEqual(saved[0].position, { x: point.x, z: point.z, y: .2 });
});
