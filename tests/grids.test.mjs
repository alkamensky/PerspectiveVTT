import test from 'node:test';
import assert from 'node:assert/strict';
import { gridMetrics, cellCenter, nearestCell, makeGridLines } from '../src/grids.js';
import { gridParameters } from '../src/view/gridShader.js';

for (const grid of ['square', 'hex']) {
  test(`${grid}: projected grid follows snapping, including odd rows and 2D offsets`, () => {
    for (const perspective of ['2d', '3d']) {
      const spec = { cols: 13, rows: 8, grid, perspective, cellSize: 1.7, gridOffsetX: .25, gridOffsetZ: -.4 };
      const [x, z, step, hex] = gridParameters(spec);
      assert.equal(step, perspective === '2d' ? 1.7 : 1);
      assert.equal(hex, Number(grid === 'hex'));
      for (const row of [0, 1, 6, 7]) {
        const centre = cellCenter(spec, 5, row);
        assert.ok(Math.abs(centre.x - (x + (5 + (hex ? row % 2 / 2 : .5)) * step)) < 1e-8);
        assert.ok(Math.abs(centre.z - (z + (hex ? row * Math.sqrt(3) / 2 : row + .5) * step)) < 1e-8);
      }
    }
  });
  test(`${grid}: cell centres snap to themselves`, () => {
    const spec = { cols: 28, rows: 19, grid };
    for (let row = 0; row < spec.rows; row++) {
      for (let col = 0; col < spec.cols; col++) {
        const point = cellCenter(spec, col, row);
        const snapped = nearestCell(spec, point.x, point.z);
        assert.equal(snapped.col, col);
        assert.equal(snapped.row, row);
        assert.ok(Math.abs(snapped.x - point.x) < 1e-9);
        assert.ok(Math.abs(snapped.z - point.z) < 1e-9);
      }
    }
  });
  test(`${grid}: extreme coordinates clamp to the scene`, () => {
    const spec = { cols: 11, rows: 9, grid };
    for (const x of [-9999, -12, 12, 9999]) {
      for (const z of [-9999, -12, 12, 9999]) {
        const cell = nearestCell(spec, x, z);
        assert.ok(cell.col >= 0 && cell.col < spec.cols);
        assert.ok(cell.row >= 0 && cell.row < spec.rows);
      }
    }
  });
  test(`${grid}: lines are generated`, () => {
    const spec = { cols: 5, rows: 6, grid };
    class V { constructor(x,y,z) { Object.assign(this,{x,y,z}); } }
    const lines = makeGridLines(spec,V);
    assert.ok(lines.length > 0);
    for (const line of lines) assert.equal(line.length, 2);
    const metrics = gridMetrics(spec);
    assert.ok(metrics.width > 0 && metrics.depth > 0);
  });
}
