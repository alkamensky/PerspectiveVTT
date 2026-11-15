import test from 'node:test';
import assert from 'node:assert/strict';
import { footprintCentres, snapFigureToGrid } from '../src/core/figureSnap.js';
import { nearestCell } from '../src/grids.js';

const spec = { cols: 24, rows: 16, grid: 'square', snap: true };
function figure(cells, grid = 'square', options = {}) { return { scale: 1, rotation: 0, base: { enabled: true, shape: 'custom', grid, cells }, ...options }; }
function aligned(grid, record, point) {
  for (const offset of footprintCentres(record)) {
    const x = point.x + offset.x, z = point.z + offset.z, cell = nearestCell(grid, x, z);
    assert.ok(Math.hypot(x - cell.x, z - cell.z) < 1e-5, `${grid.grid}: ${x}, ${z} misses cell centre`);
  }
}

test('two-square base snaps its cells to the board rather than miniature centroid', () => {
  const record = figure([[0, 0], [1, 0]]);
  const point = snapFigureToGrid(spec, record, { x: 2.2, y: .7, z: 1.2 });
  assert.equal(point.x, 2); assert.equal(point.z, 1.5); assert.equal(point.y, .7);
  aligned(spec, record, point);
  const again = snapFigureToGrid(spec, record, point); assert.deepEqual(again, point);
});

test('asymmetric bases align all selected square/hex cells at matching rotations and scales', () => {
  for (const grid of ['square', 'hex']) for (const rotation of grid === 'hex' ? [0, 60, 120, 180, 300] : [0, 90, 180, 270]) for (const scale of [1, 2]) {
    const board = { ...spec, grid };
    const record = figure([[0, 0], [1, 0], [0, 1]], grid, { rotation, scale });
    for (const point of [{ x: 2.2, z: 1.2 }, { x: -100, z: 100 }, { x: 100, z: -100 }]) aligned(board, record, snapFigureToGrid(board, record, point));
  }
});

test('single cells, circles and disabled bases retain ordinary snapping; free movement is untouched', () => {
  const point = { x: 2.2, y: 0, z: 1.2 };
  for (const record of [null, figure([[0, 0]]), { base: { enabled: true, shape: 'circle', diameter: 3 } }, { base: { enabled: false } }]) {
    const snap = snapFigureToGrid(spec, record, point), expected = nearestCell(spec, point.x, point.z);
    assert.equal(snap.x, expected.x); assert.equal(snap.z, expected.z);
  }
  assert.deepEqual(snapFigureToGrid({ ...spec, snap: false }, figure([[0, 0], [1, 0]]), point), point);
});

test('nonmatching rotations preserve orientation and align a base cell without invalid positions', () => {
  const record = figure([[0, 0], [1, 0]], 'square', { rotation: 15 });
  const point = snapFigureToGrid(spec, record, { x: 1, z: 2 });
  assert.equal(record.rotation, 15);
  assert.ok(Number.isFinite(point.x + point.z));
  assert.ok(footprintCentres(record).some(offset => {
    const cell = nearestCell(spec, point.x + offset.x, point.z + offset.z);
    return Math.hypot(point.x + offset.x - cell.x, point.z + offset.z - cell.z) < 1e-5;
  }));
});
