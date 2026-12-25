import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeBase, baseGeometry, baseCentre, connectedBase } from '../src/core/bases.js';

test('model rotation defaults to zero and never rotates the footprint', () => {
  const base = { shape: 'custom', cells: [[0, 0], [1, 0], [0, 1]] };
  assert.equal(normalizeBase(base).modelRotation, 0);
  assert.equal(normalizeBase({ modelRotation: 'invalid' }).modelRotation, 0);
  assert.equal(normalizeBase({ modelRotation: 200 }).modelRotation, 180);
  const turned = normalizeBase({ ...base, modelRotation: -75 });
  assert.equal(turned.modelRotation, -75);
  assert.deepEqual(baseGeometry(turned), baseGeometry(base));
});

test('miniature centre lies between two cells and at the area centroid for asymmetric footprints', () => {
  assert.deepEqual(baseCentre({ shape: 'custom', cells: [[0, 0], [1, 0]] }), { x: .5, z: 0 });
  assert.deepEqual(baseCentre({ shape: 'custom', cells: [[0, 0], [0, 1]], cellSize: 2 }), { x: 0, z: 1 });
  for (const grid of ['square', 'hex']) {
    const base = { shape: 'custom', grid, cells: [[0, 0], [1, 0], [0, 1]], height: .2 };
    const geometry = baseGeometry(base);
    let area = 0, x = 0, z = 0;
    for (let i = 0; i < geometry.indices.length; i += 3) {
      const points = geometry.indices.slice(i, i + 3).map(index => geometry.positions.slice(index * 3, index * 3 + 3));
      if (!points.every(point => point[1] === .2)) continue;
      const [a, b, c] = points;
      const triangleArea = Math.abs((b[0] - a[0]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[0] - a[0])) / 2;
      area += triangleArea; x += triangleArea * (a[0] + b[0] + c[0]) / 3; z += triangleArea * (a[2] + b[2] + c[2]) / 3;
    }
    assert.ok(Math.abs(x / area) < 1e-10); assert.ok(Math.abs(z / area) < 1e-10);
  }
  assert.deepEqual(baseCentre({ shape: 'circle' }), { x: 0, z: 0 });
});

test('base normalization clamps dimensions, removes invalid cells and preserves miniature centre', () => {
  const base = normalizeBase({ size: 5, height: 10, diameter: -3, cells: [[1, 0], [1, 0], [30, 30], [.1, 1]] });
  assert.equal(base.height, 1); assert.equal(base.diameter, .5);
  assert.deepEqual(base.cells, [[1, 0], [0, 0]]);
  assert.equal(normalizeBase(null).shape, 'circle');
});

test('adjacent squares and hexagons form one surface without internal side walls', () => {
  for (const [grid, perimeter] of [['square', 6], ['hex', 10]]) {
    const config = { shape: 'custom', grid, cells: [[0, 0], [1, 0]] };
    const mesh = baseGeometry(config);
    assert.equal(mesh.boundaryEdges, perimeter);
    assert.equal(mesh.uvs.length, mesh.positions.length / 3 * 2);
    assert.ok(mesh.indices.every(index => index >= 0 && index < mesh.positions.length / 3));
    assert.equal(connectedBase(config), true);
    assert.equal(connectedBase({ ...config, cells: [[0, 0], [2, 0]] }), false);
  }
});

test('circle and custom base geometries have finite bounds and exact height', () => {
  const circle = baseGeometry({ diameter: 2, height: .25 });
  assert.equal(circle.width, 2); assert.equal(circle.depth, 2); assert.equal(circle.boundaryEdges, 64);
  for (const geometry of [circle, baseGeometry({ shape: 'custom', grid: 'hex', cells: [[0, 0], [0, 1], [1, 0]] })]) {
    assert.ok(geometry.positions.every(Number.isFinite));
    assert.equal(Math.min(...geometry.positions.filter((_, index) => index % 3 === 1)), 0);
  }
});
