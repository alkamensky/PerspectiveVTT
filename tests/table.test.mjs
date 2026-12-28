import test from 'node:test';
import assert from 'node:assert/strict';
import { cellCenter } from '../src/grids.js';
import { cellCorners, measure, gmColor, playerColors } from '../src/core/table.js';

test('straight distance uses map scale, square movement charges one step per diagonal', () => {
  const grid = { perspective: '2d', grid: 'square', cols: 12, rows: 10, cellSize: 1.75, gridOffsetX: .25, gridOffsetZ: -.3 };
  const a = cellCenter(grid, 1, 0), b = cellCenter(grid, 4, 4);
  assert.equal(measure(grid, a, b, false).distance, 5);
  assert.equal(measure(grid, a, b, true).distance, 4);
  assert.equal(measure(grid, a, { ...a, x: a.x + .8 }, true).distance, 0);
  assert.equal(cellCorners(grid, a).length, 4);
});

test('pointy-top hex distances match shortest paths across both row parities and shifted negative rows', () => {
  for (const perspective of ['2d', '3d']) {
    const grid = { perspective, grid: 'hex', cols: 16, rows: 16, cellSize: .7, gridOffsetX: .31, gridOffsetZ: -.18 };
    const center = (col, row) => cellCenter(grid, col, row);
    for (const row of perspective === '2d' ? [-3, -2, 0, 1] : [3, 4]) {
      const start = center(4, row);
      const shift = row % 2 ? 1 : -1;
      for (const r of [row - 1, row + 1]) for (const c of [4, 4 + shift]) {
        assert.equal(measure(grid, start, center(c, r), true).distance, 1);
      }
      assert.equal(measure(grid, start, center(4, row + 6), true).distance, 6);
      assert.equal(measure(grid, center(9, row + 4), start, true).distance, 7);
      assert.equal(cellCorners(grid, start).length, 6);
    }
  }
});

test('the ten distinct colors exclude GM white', () => {
  assert.equal(new Set(playerColors).size, 10);
  assert.equal(playerColors.includes(gmColor), false);
});
