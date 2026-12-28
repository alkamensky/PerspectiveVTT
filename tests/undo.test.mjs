import test from 'node:test';
import assert from 'node:assert/strict';
import Babylon from 'babylonjs';
import { fakeBrowser, settleUI } from './helpers/browser.mjs';
import { touchesStroke } from '../src/core/table.js';
import { makeScene, makeFigure } from '../src/core/project.js';
import { TableHistory, undoFigure, erasedItems, restoreMarks } from '../src/core/undo.js';
import { RoomConnection } from '../src/network/client.js';

test('eraser hits between sparse events, along edges, on clicks and on isolated dots', () => {
  const a = { x: 0, y: 0 }, b = { x: 200, y: 0 };
  assert.ok(touchesStroke(a, b, { x: 99, y: -70 }, { x: 81, y: 33 }));
  assert.ok(touchesStroke(a, b, { x: 12, y: 8 }, { x: 120, y: 8 }));
  assert.ok(!touchesStroke(a, b, { x: 12, y: 9 }, { x: 120, y: 9 }));
  assert.ok(!touchesStroke(a, b, { x: 209, y: 0 }, { x: 250, y: 0 }));
  assert.ok(touchesStroke(a, a, { x: 0, y: -20 }, { x: 0, y: 20 }));
  const dot = { x: 110, y: 2 };
  assert.ok(touchesStroke(a, b, dot, dot));
});

test('one drag spans many packets and a snap, returning to its origin consumes no undo slot', () => {
  const history = new TableHistory();
  const figure = x => ({ id: 'a', position: { x } });
  for (let x = 1; x <= 100; x++) history.figure('p', 's', 1, figure(x - 1), figure(x));
  history.figure('p', 's', 2, figure(100), figure(105));
  history.figure('p', 's', 2, figure(105), figure(100));
  const entry = history.latest('p', 's');
  assert.deepEqual(undoFigure(entry, [figure(100)]), [figure(0)]);
  history.forget('p', entry);
  assert.equal(history.latest('p', 's'), undefined);
});

test('disjoint edits are preserved while a later move invalidates even a coincident position', () => {
  const history = new TableHistory();
  const a = { id: 'a', position: { x: 0 } }, b = { ...a, position: { x: 5 } };
  const named = { ...b, name: 'GM' };
  history.figure('p', 's', 1, a, b);
  history.figure('gm', 's', 1, b, named);
  const entry = history.latest('p', 's');
  assert.deepEqual(undoFigure(entry, [named]), [{ ...a, name: 'GM' }]);
  history.figure('gm', 's', 2, named, a);
  history.figure('gm', 's', 3, a, named);
  assert.equal(undoFigure(entry, [named]), null);
  assert.equal(undoFigure(entry, []), null);
});

test('undo restores the order of multiple erased marks, with per-member limits and scene isolation', () => {
  const marks = ['a', 'b', 'c', 'd'].map(id => ({ id }));
  const items = erasedItems(marks, new Set(['a', 'c']));
  assert.deepEqual(restoreMarks([marks[1], marks[3], { id: 'e' }], items), [...marks, { id: 'e' }]);
  const history = new TableHistory();
  history.push('gm', { sceneId: 'old', kind: 'erase', items });
  history.push('p', { sceneId: 'old', kind: 'mark', id: 'a' });
  for (let id = 0; id < 64; id++) history.push('p', { sceneId: 'new', kind: 'mark', id });
  assert.equal(history.latest('p', 'old'), undefined);
  assert.equal(history.latest('gm', 'old').items, items);
  history.prune([{ id: 'new' }]);
  assert.equal(history.latest('gm', 'old'), undefined);
  assert.equal(history.latest('p', 'new').id, 63);
});

test('a queued undo waits for acknowledgement, never rolls back an earlier edit on rejection or reconnect', t => {
  const scene = makeScene('Test');
  scene.figures.push(makeFigure('stock', 'Piece', { x: .5, y: 0, z: .5 }, 'file'));
  const project = { version: 1, activeId: scene.id, scenes: [scene] };
  const sent = [], previous = globalThis.WebSocket;
  globalThis.WebSocket = class {
    readyState = 1;
    send(data) { sent.push(JSON.parse(data)); }
    close() {}
  };
  const room = new RoomConnection({ base: 'http://localhost' }, { project, session: { role: 'player' } });
  t.after(() => { room.dispose(); globalThis.WebSocket = previous; });
  room.connect(); room.connected = true;
  room.resetTable({ sceneId: scene.id });
  const reply = type => room.ws.onmessage({ data: JSON.stringify({ type, id: sent.at(-1).id }) });
  const undo = () => room.sendTable({ type: 'undo', sceneId: scene.id });
  const state = { project: structuredClone(project), tableStep: 10 };
  room.attach({ state, apply: p => { state.project = p; } });
  state.project.scenes[0].figures[0].position.x = 2.5;
  room.capture(); undo();
  assert.deepEqual(sent.map(m => m.type), ['operations']);
  assert.equal(sent[0].step, 10);
  reply('ack');
  assert.deepEqual(sent.map(m => m.type), ['operations', 'undo']);
  reply('ack');
  room.sendTable({ type: 'erase', sceneId: scene.id, ids: ['a'] });
  undo(); reply('error');
  assert.equal(room.table.erasing.size, 0);
  assert.equal(room.pending.length, 0);
  assert.deepEqual(sent.map(m => m.type), ['operations', 'undo', 'erase']);
  undo(); room.ws.onclose({ code: 1006 });
  assert.equal(room.inFlight, null);
  assert.equal(room.pending.length, 0);
});

test('offline Ctrl+Z on a Russian keyboard undoes a drag, deletion and duplication without replacing the camera', async () => {
  const { elements } = fakeBrowser(Babylon);
  const { startApplication } = await import('../src/application.js');
  const { state, commands } = await startApplication({ initializeStorage: async () => {} });
  const view = state.view, scene = view.scene, camera = scene.activeCamera;
  view.engine.stopRenderLoop();
  async function undo(repeat = false) {
    const event = Object.assign(new Event('keydown', { cancelable: true }), { key: 'я', code: 'KeyZ', ctrlKey: true, repeat });
    window.dispatchEvent(event);
    assert.ok(event.defaultPrevented);
    await settleUI();
  }
  try {
    const { id, position } = structuredClone(state.active.figures[0]);
    view.select(id);
    for (const dx of [1, 2, 3]) view.transformItem(id, { position: { ...position, x: position.x + dx } });
    view.callbacks.onMoveEnd(id);
    await undo(true);
    assert.equal(commands.figure(id).position.x, position.x + 3);
    await undo();
    assert.deepEqual(commands.figure(id).position, position);
    assert.equal(view.entries.get(id).root.position.x, position.x);
    await elements.get('duplicate-item').fire('click');
    const copy = view.selectedId;
    assert.notEqual(copy, id);
    await elements.get('delete-item').fire('click');
    assert.ok(!commands.figure(copy));
    await undo();
    assert.ok(commands.figure(copy) && view.entries.has(copy));
    await undo();
    assert.ok(!commands.figure(copy) && !view.entries.has(copy));
    assert.equal(view.scene, scene);
    assert.equal(scene.activeCamera, camera);
  } finally { view.dispose(); }
});
