import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomStorage } from '../src/network/storage.js';
import { RoomConnection } from '../src/network/client.js';
import { diffProject } from '../src/network/protocol.js';
import { makeScene, makeFigure } from '../src/core/project.js';

function project() { const s = makeScene('Test'); s.figures = [makeFigure('stock', 'Shared', { x: .5, y: 0, z: .5 }, 'file')]; return { version: 1, activeId: s.id, scenes: [s] }; }
test('room storage shares in-flight blob downloads, uses no-store and releases old scene resources', async t => {
  const connection = { base: 'http://localhost:5180', id: 'room', token: 'player-token', canonical: project() };
  const storage = new RoomStorage(connection); const original = globalThis.fetch; t.after(() => { globalThis.fetch = original; storage.dispose(); });
  let requests = 0, signal;
  globalThis.fetch = async (url, options) => { requests++; signal = options.signal; assert.equal(options.cache, 'no-store'); assert.equal(options.credentials, 'omit'); assert.equal(options.headers.Authorization, 'Bearer player-token'); return { ok: true, blob: async () => new Blob(['model']) }; };
  storage.update([{ id: 'file', name: 'file.glb', kind: 'figure', hash: 'same-file' }], connection.canonical);
  const [a, b] = await Promise.all([storage.getAsset('file'), storage.getAsset('file')]);
  assert.equal(requests, 1); assert.equal(a, b); assert.equal(storage.cache.size, 1);
  connection.canonical.scenes[0].figures = []; storage.update([], connection.canonical);
  assert.equal(storage.cache.size, 0); assert.equal(signal.aborted, true);
  await assert.rejects(storage.getAsset('file'), /больше не относится/);
});
test('an incoming remote edit preserves a player move waiting for acknowledgement and does not echo it twice', async t => {
  const originalWindow = globalThis.window; globalThis.window = { location: { origin: 'http://localhost:5180' } }; t.after(() => { globalThis.window = originalWindow; });
  const initial = project(), snapshot = { project: initial, revision: 0, assets: [], members: [], session: { role: 'player', playerId: 'p1' } };
  const connection = new RoomConnection({ base: 'http://localhost:5180', id: 'room', token: 'token' }, snapshot); t.after(() => connection.dispose());
  const state = { project: structuredClone(initial) };
  connection.attach({ state, apply: p => { state.project = p; }, onError: message => { throw new Error(message); } });
  state.project.scenes[0].figures[0].position = { x: 4.5, y: 0, z: .5 }; connection.capture();
  assert.equal(connection.pending.length, 1);
  const remote = structuredClone(initial); remote.scenes[0].figures[0].name = 'Remote rename';
  connection.canonical = remote; connection.apply();
  assert.equal(state.project.scenes[0].figures[0].name, 'Remote rename'); assert.equal(state.project.scenes[0].figures[0].position.x, 4.5);
  connection.capture(); assert.equal(connection.pending.length, 1);
  const sent = []; connection.ws = { readyState: 1, send: text => sent.push(JSON.parse(text)), close() {} }; connection.connected = true; connection.flush();
  assert.equal(sent.length, 1); assert.equal(sent[0].operations.length, 1); assert.equal('name' in sent[0].operations[0].patch, false);
  assert.ok(diffProject(initial, remote).length);
});

test('initial room camera waits for the board and applies once per scene', async t => {
  const previous = globalThis.WebSocket;
  globalThis.WebSocket = class { send() {} close() {} };
  t.after(() => { globalThis.WebSocket = previous; });
  const initial = project();
  const connection = new RoomConnection({ base: 'http://localhost:5180', id: 'room', token: 'test' }, {
    project: initial, revision: 0, assets: [], members: [], session: { role: 'player', playerId: 'p1' },
  });
  t.after(() => connection.dispose());
  let ready = false; const applied = [];
  const state = { project: structuredClone(initial) };
  connection.attach({ state, apply: p => { state.project = p; }, applyCamera: camera => { if (!ready) return false; applied.push(camera); return true; } });
  connection.connect();
  const receive = packet => connection.ws.onmessage({ data: JSON.stringify(packet) });
  const camera = { perspective: '3d', position: { x: 8, y: 10, z: -12 }, rotation: { x: .5, y: 2.8, z: 0 } };
  receive({ type: 'camera', sceneId: initial.activeId, camera });
  assert.equal(applied.length, 0);
  ready = true; connection.applyInitialCamera();
  assert.deepEqual(applied, [camera]);
  receive({ type: 'camera', sceneId: initial.activeId, camera: { ...camera, position: { x: 50, y: 10, z: 0 } } });
  assert.equal(applied.length, 1, 'Subsequent GM movement must not replace a player viewpoint');
  const next = makeScene('Next');
  const nextProject = { version: 1, activeId: next.id, scenes: [next] };
  receive({ type: 'patch', revision: 1, operations: diffProject(initial, nextProject), assets: [], members: [] });
  receive({ type: 'camera', sceneId: next.id, camera });
  assert.equal(applied.length, 2);
});
