import test from 'node:test';
import assert from 'node:assert/strict';
import Babylon from 'babylonjs';
import { fakeBrowser, settleUI } from './helpers/browser.mjs';
import { makeScene } from '../src/core/project.js';
import { makeFigure } from '../src/core/project.js';
import { RoomConnection } from '../src/network/client.js';
import { useRoomStorage } from '../src/storage.js';

test('application wiring connects selection, camera, library and scene switching', async () => {
  const { elements, nodes, saved } = fakeBrowser(Babylon);
  const { startApplication } = await import('../src/application.js');
  const { state, commands } = await startApplication({ initializeStorage: async () => {} });
  state.view.engine.stopRenderLoop();
  const el = id => elements.get(id);
  try {
    assert.equal(el('active-title').textContent, 'Первая экспедиция');
    const figure = state.active.figures[0];
    state.view.select(figure.id);
    assert.equal(el('selected-name').textContent, figure.name);
    assert.equal(el('selected-pill').hidden, false);
    el('object-name').value = 'Renamed robot';
    await el('object-name').fire('change');
    el('object-scale').value = '2';
    await el('object-scale').fire('change');
    await el('handle-turn').fire('keydown', {key:'ArrowRight',shiftKey:true});
    assert.equal(commands.figure(figure.id).name, 'Renamed robot');
    assert.equal(commands.figure(figure.id).scale, 2);
    assert.equal(commands.figure(figure.id).rotation, 15);
    assert.equal(state.view.entries.get(figure.id).root.scaling.x, 2);
    await el('selected-follow').fire('click');
    assert.equal(state.view.cameraInfo().mode, 'follow');
    await el('camera-exit').fire('click');
    assert.equal(state.view.cameraInfo().mode, 'free');
    await el('dock-library').fire('click');
    await settleUI();
    assert.equal(el('library-backdrop').hidden, false);
    const scenesTab = nodes.find(node => node.dataset.libraryCategory === 'scenes');
    await scenesTab.fire('click');
    const grid = el('library-body').children.find(child => child.className === 'library-grid');
    assert.equal(grid.children.length, 1);
    assert.equal(el('asset-add-backdrop').hidden, true);
    await el('library-add').fire('click');
    assert.equal(el('asset-add-backdrop').hidden, false);
    assert.equal(state.project.scenes.length, 1);
    assert.match(el('asset-add-settings').innerHTML, /new-scene-form/);
    await el('asset-add-back').fire('click');
    await settleUI();
    const firstScene = state.active;
    const second = commands.addScene(makeScene('Second scene'));
    const button = { dataset: { action: 'open-scene', id: second.id }, disabled: false };
    await el('library-body').fire('click', { target: { closest: () => button } });
    await settleUI();
    assert.equal(state.active.id, second.id);
    assert.equal(el('active-title').textContent, 'Second scene');
    assert.equal(state.view.entries.size, 0);
    button.dataset.id = firstScene.id;
    await el('library-body').fire('click', { target: { closest: () => button } });
    await settleUI();
    state.view.select(figure.id);
    assert.equal(el('selected-name').textContent, 'Renamed robot');
    await el('duplicate-item').fire('click');
    assert.equal(state.active.figures.length, 3);
    await el('delete-item').fire('click');
    assert.equal(state.active.figures.length, 2);
    await new Promise(resolve => setTimeout(resolve, 190));
    const persisted = JSON.parse(saved.get('three-d-owlbear-scenes-v1'));
    assert.equal(persisted.scenes[0].figures[0].name, 'Renamed robot');
    assert.equal(el('save-status').textContent, '● Сохранено локально');
  } finally { state.view.dispose(); }
});

test('a room attaches and sends player movement before a slow model finishes loading', async () => {
  const { elements } = fakeBrowser(Babylon);
  const scene = makeScene('Network startup');
  scene.figures = [makeFigure('stock', 'Ready', { x: .5, z: .5 }), makeFigure('glb', 'Slow', { x: 2.5, z: .5 }, 'slow')];
  const project = { version: 1, activeId: scene.id, scenes: [scene] };
  const room = new RoomConnection({ base: 'http://localhost:5180', id: 'room', token: 'test' }, {
    project, revision: 0, assets: [], members: [], session: { role: 'player', playerId: 'p1' },
  });
  const sent = [];
  room.connected = true;
  room.ws = { send: data => sent.push(JSON.parse(data)), close() {} };
  let release;
  const waiting = new Promise(resolve => { release = resolve; });
  useRoomStorage({ loadProject: async () => structuredClone(project), listAssets: async () => [], getAsset: () => waiting, saveProject: async () => room.capture() });
  const { startApplication } = await import('../src/application.js');
  let application;
  const starting = startApplication({ initializeStorage: async () => {}, room, session: room.session }).then(app => { application = app; return app; });
  try {
    for (let i = 0; i < 4; i++) await settleUI();
    assert.ok(application, 'Model downloads must not delay application startup');
    assert.ok(room.state, 'The room must be attached while the model is pending');
    assert.equal(application.state.roomSession, true);
    await new Promise(resolve => setTimeout(resolve, 180));
    assert.match(elements.get('save-status').textContent, /Сетевая партия/);
    application.commands.updateFigure(scene.figures[0].id, { position: { x: 7.5, y: 0, z: .5 } });
    room.flush();
    assert.equal(sent.find(packet => packet.type === 'operations').operations[0].patch.position.x, 7.5);
  } finally {
    release(null);
    application = await starting;
    application.state.view.dispose();
  }
});
