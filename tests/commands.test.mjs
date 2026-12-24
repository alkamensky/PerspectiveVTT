import test from 'node:test';
import assert from 'node:assert/strict';
import { createProjectState, makeScene, makeFigure } from '../src/core/project.js';
import { createCommands } from '../src/core/commands.js';

test('legacy project keeps scene/asset IDs through commands and a JSON round trip', () => {
  const scene = makeScene('Saved scene');
  const figure = makeFigure('glb', 'Robot', { x: 1, y: 2, z: 3 }, 'existing-asset');
  scene.figures.push(figure);
  const project = { version: 1, activeId: scene.id, scenes: [scene] };
  const state = createProjectState(project);
  const commands = createCommands(state);
  assert.equal(state.project, project);
  commands.openScene(scene.id);
  commands.updateFigure(figure.id, { rotation: 75, position: { x: 4, y: 2, z: 5 } });
  const restored = createProjectState(JSON.parse(JSON.stringify(state.project)));
  const reopened = createCommands(restored);
  reopened.openScene(scene.id);
  assert.equal(reopened.figure(figure.id).assetId, 'existing-asset');
  assert.equal(reopened.figure(figure.id).rotation, 75);
  assert.deepEqual(reopened.figure(figure.id).position, { x: 4, y: 2, z: 5 });
});

test('commands isolate records between scenes and caller-owned position objects', () => {
  const state = createProjectState(null);
  const commands = createCommands(state);
  commands.openScene(state.project.activeId);
  const first = state.active;
  const input = makeFigure('stock', 'First', { x: 1, z: 2 });
  commands.addFigure(input);
  input.position.x = 900;
  assert.equal(commands.figure(input.id).position.x, 1);
  const position = { x: 8, y: 0, z: 9 };
  commands.updateFigure(input.id, { position });
  position.x = 800;
  assert.equal(commands.figure(input.id).position.x, 8);
  const second = commands.addScene(makeScene('Second'));
  commands.openScene(second.id);
  assert.equal(commands.updateFigure(input.id, { rotation: 90 }), null);
  assert.equal(commands.openScene('missing'), null);
  assert.equal(state.active.id, second.id);
  commands.openScene(first.id);
  assert.equal(commands.figure(input.id).rotation, 0);
  assert.equal(commands.removeFigure(input.id), true);
  assert.equal(commands.figure(input.id), null);
});

test('scene configuration changes preserve assets and the last scene cannot be removed', () => {
  const state = createProjectState(null);
  const commands = createCommands(state);
  commands.openScene(state.project.activeId);
  commands.updateConfig({ imageId: 'image', mapId: 'map' });
  commands.updateConfig({ snap: false, showGrid: false });
  commands.updateScene({ name: 'Renamed' });
  assert.equal(state.active.config.imageId, 'image');
  assert.equal(state.active.config.mapId, 'map');
  assert.equal(state.active.config.snap, false);
  assert.equal(state.active.name, 'Renamed');
  assert.equal(commands.removeScene(state.active.id), false);
  const other = commands.addScene(makeScene('Other'));
  state.project.libraryMembership = { scenes: { [other.id]: 'folder', [state.active.id]: 'folder' } };
  assert.equal(commands.removeScene(other.id), true);
  assert.deepEqual(state.project.libraryMembership.scenes, { [state.active.id]: 'folder' });
  assert.deepEqual(state.project.scenes, [state.active]);
});
