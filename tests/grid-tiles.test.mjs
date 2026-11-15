import test from 'node:test';
import assert from 'node:assert/strict';
import { gridMetrics, cellCenter, nearestCell } from '../src/grids.js';
import { tileBounds, snapMapTile, mapBounds } from '../src/core/mapTiles.js';
import { makeScene, makeFigure } from '../src/core/project.js';
import { visibleProject, updateProject, validateProject } from '../server/roomPolicy.mjs';
import { assetReferences } from '../src/network/protocol.js';

test('grid density changes cell spacing without resizing the main map; infinite snapping matches all hex row parities', () => {
  for (const grid of ['square','hex']) {
    const config = { perspective: '2d', cols: 24, rows: 16, grid, cellSize: .25, gridOffsetX: .13, gridOffsetZ: -.22 };
    assert.deepEqual(gridMetrics(config), gridMetrics({ ...config, cellSize: 1 }));
    const a = cellCenter(config, 3, 2), b = cellCenter(config, 4, 2);
    assert.ok(Math.abs(b.x - a.x - .25) < 1e-8);
    for (const row of [-300,-3,-2,0,1,400]) for (const col of [-600,-1,0,7,1000]) {
      const center = cellCenter(config, col, row), nearest = nearestCell(config, center.x + .001, center.z - .001);
      assert.equal(nearest.col, col); assert.equal(nearest.row, row);
    }
    const explicit = { ...config, mapWidth: 130, mapHeight: 75 };
    assert.equal(gridMetrics(explicit).width, 130); assert.equal(gridMetrics(explicit).depth, 75);
  }
});
test('map edges attach to the main map and to other scaled maps; distant edges do not attract', () => {
  const config = { perspective: '2d', cols: 20, rows: 12, grid: 'square', snap: true };
  const tile = { id: 'extra', kind: 'map-tile', mapSize: { width: 8, height: 6 }, scale: 1.5, rotation: 0, position: { x: 0, z: 0 } };
  const point = snapMapTile(config, tile, { x: 16.1, y: 0, z: .1 }, [], .25);
  assert.equal(point.x, 16); assert.equal(tileBounds({ ...tile, position: point }).minX, 10);
  const second = { ...tile, id: 'second', position: { x: 28.1, z: .1 } };
  const next = snapMapTile(config, second, second.position, [{ ...tile, position: point }], .25);
  assert.equal(next.x, 28);
  const far = snapMapTile(config, tile, { x: 16.1, z: 100 }, [], .25); assert.equal(far.x, 16.1);
  assert.equal(mapBounds(config, [{ ...tile, position: point }]).maxX, 22);
});
test('additional maps and dense grids round trip player snapshots; only the GM can edit or remove maps', () => {
  const scene = makeScene('Atlas', { perspective: '2d', cols: 24, rows: 16, grid: 'hex', cellSize: .1, mapWidth: 100, mapHeight: 70 });
  const tile = makeFigure('map-tile', 'East', { x: 100, z: 0 }, 'east-map'); tile.mapSize = { width: 100, height: 70 }; scene.figures.push(tile);
  const project = { version: 1, activeId: scene.id, scenes: [scene] };
  validateProject(project);
  const visible = visibleProject(project, 'player'); assert.deepEqual(visible.scenes[0].figures[0].mapSize, tile.mapSize);
  assert.ok(assetReferences(visible).has('east-map'));
  const operation = { scope: 'figure', sceneId: scene.id, id: tile.id, patch: { position: { x: 200, y: 0, z: 0 }, scale: 2 } };
  const next = updateProject(project, [operation], 'gm'); assert.equal(next.scenes[0].figures[0].position.x, 200);
  assert.throws(() => updateProject(project, [operation], 'player'));
  assert.throws(() => updateProject(project, [{ scope: 'figure.remove', sceneId: scene.id, id: tile.id }], 'player'));
  const bad = structuredClone(project); bad.scenes[0].config.cellSize = 0; assert.throws(() => validateProject(bad));
  bad.scenes[0].config.cellSize = .1; bad.scenes[0].figures[0].mapSize.width = Infinity; assert.throws(() => validateProject(bad));
});
