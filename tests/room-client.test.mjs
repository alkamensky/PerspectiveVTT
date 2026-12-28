import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomStorage } from '../src/network/storage.js';
import { RoomConnection } from '../src/network/client.js';
import { diffProject } from '../src/network/protocol.js';
import { makeScene, makeFigure } from '../src/core/project.js';
import { uploadSceneAssets } from '../src/ui/multiplayer.js';

test('one stalled or failed upload does not starve other files or a newly opened scene', async () => {
  const scene = project().scenes[0];
  scene.figures.push(makeFigure('glb', 'Second', { x: 2, z: 0 }, 'missing'));
  scene.figures.push(makeFigure('glb', 'Third', { x: 2, z: 0 }, 'third'));
  const connection = { canonical: { activeId: scene.id, scenes: [scene] }, catalog: [], connected: true };
  const started = [], failed = [], gate = Promise.withResolvers();
  const job = uploadSceneAssets(connection, new Set(), async id => {
    started.push(id);
    if (id === 'file') await gate.promise;
    if (id === 'missing') throw new Error('test failure');
    if (id === 'third') connection.canonical.scenes[0].figures = [makeFigure('glb', 'Next', { x: 0, z: 0 }, 'new')];
  }, e => failed.push(e.message));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(started, ['file', 'missing', 'third', 'new']);
  gate.resolve(); await job;
  assert.deepEqual(failed, ['test failure']);
});

function project() { const s = makeScene('Test'); s.figures = [makeFigure('stock', 'Shared', { x: .5, y: 0, z: .5 }, 'file')]; return { version: 1, activeId: s.id, scenes: [s] }; }
test('only visible files are uploaded, including replacements for originals in old rooms', async () => {
  const canonical = project();
  canonical.scenes[0].figures.push({ ...makeFigure('glb', 'Secret', { x: 0, z: 0 }, 'secret'), visible: false });
  const connection = { canonical, catalog: [{ id: 'file', delivery: 'legacy' }], connected: true };
  const sent = [], uploaded = new Set();
  const send = () => uploadSceneAssets(connection, uploaded, async id => sent.push(id), assert.fail);
  await send();
  assert.deepEqual(sent, ['file']);
  canonical.scenes[0].figures[1].visible = true;
  await send();
  assert.deepEqual(sent, ['file', 'secret']);
});

test('a late room model, legacy original and placeholder do not block the three player download slots', async t => {
  const canonical = project();
  const assets = ['file', 'a', 'b', 'c', 'd', 'marker'].map(id => ({ id }));
  canonical.scenes[0].figures = assets.map(a => makeFigure('glb', 'Test', { x: 0, z: 0 }, a.id));
  const storage = new RoomStorage({ base: 'http://localhost', id: 'test', token: 'test', canonical });
  const original = globalThis.fetch, gate = Promise.withResolvers(), requests = [];
  t.after(() => { globalThis.fetch = original; storage.dispose(); });
  globalThis.fetch = async url => {
    requests.push(url.split('/').pop());
    await gate.promise;
    return { ok: true, blob: async () => new Blob(['copy']) };
  };
  assets[0].delivery = 'legacy'; assets[5].delivery = 'placeholder';
  storage.update(assets, canonical);
  const all = Promise.all(assets.map(a => storage.getAsset(a.id)));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(requests, ['a', 'b', 'c']);
  storage.update([{ id: 'file', delivery: 'compact' }, ...assets.slice(1)], canonical);
  gate.resolve();
  const result = await all;
  assert.equal(result[0].delivery, 'compact');
  assert.equal(result[5].delivery, 'placeholder');
  assert.deepEqual(requests, ['a', 'b', 'c', 'd', 'file']);
});

test('a long drag waiting for acknowledgement sends the latest pose in one operation', t => {
  const initial = project(), state = { project: structuredClone(initial) };
  const connection = new RoomConnection({ base: 'http://localhost' }, { project: initial, session: { role: 'player' } });
  t.after(() => connection.dispose());
  connection.attach({ state, apply: p => { state.project = p; } });
  const f = state.project.scenes[0].figures[0];
  for (let i = 1; i <= 600; i++) {
    f.position.x = i / 100;
    if (i % 3 === 0) f.rotation = i / 10;
    connection.capture();
  }
  const sent = [];
  connection.ws = { send: text => sent.push(JSON.parse(text)), close() {} };
  connection.connected = true; connection.flush();
  assert.equal(sent[0].operations.length, 1);
  assert.deepEqual(sent[0].operations[0].patch, { position: { x: 6, y: 0, z: .5 }, rotation: 60 });
  assert.equal(connection.pending.length, 0);
});

test('drag previews skip the acknowledgement queue and leave a reliable final position', t => {
  const initial = project(), state = { project: structuredClone(initial) };
  const connection = new RoomConnection({ base: 'http://localhost' }, { project: initial, session: { role: 'player' } });
  t.after(() => connection.dispose());
  connection.attach({ state, apply: p => { state.project = p; } });
  const sent = [];
  connection.ws = { readyState: 1, bufferedAmount: 0, send: text => sent.push(JSON.parse(text)), close() {} };
  connection.connected = connection.motionEnabled = true;
  const f = state.project.scenes[0].figures[0];
  f.name = 'New'; connection.capture(); connection.flush();
  f.position.x = 2;
  connection.capture('updateFigure', f, { position: f.position });
  assert.equal(sent[1]?.type, 'motion');
  assert.equal(sent[1].position.x, 2);
  f.position.x = 4;
  connection.capture('updateFigure', f, { position: f.position });
  connection.apply();
  assert.equal(state.project.scenes[0].figures[0].position.x, 4);
  assert.equal(connection.pending.length, 1);
  assert.equal(connection.pending[0].patch.position.x, 4);
});

test('room storage shares downloads, uses no-store and hides inactive scene resources', async t => {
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

function playerFiles(t, budget) {
  const connection = { base: 'http://localhost', id: 'room', token: 'player', canonical: project() };
  const storage = new RoomStorage(connection, budget);
  const requests = [];
  t.mock.method(globalThis, 'fetch', async url => {
    const id = url.split('/').pop();
    requests.push(id);
    return new Response(new Blob([id]));
  });
  t.after(() => storage.dispose());
  function show(id, hash = id, delivery) {
    const scene = makeScene(id, { perspective: '2d', imageId: id });
    connection.canonical = { version: 1, activeId: scene.id, scenes: [scene] };
    storage.update([{ id, hash, delivery }], connection.canonical);
  }
  return { storage, requests, show };
}

test('A → B → A reuses the downloaded file only after the room advertises it again', async t => {
  const { storage, requests, show } = playerFiles(t);
  show('a');
  const first = await storage.getAsset('a');
  show('b');
  await storage.getAsset('b');
  assert.deepEqual((await storage.listAssets()).map(a => a.id), ['b']);
  await assert.rejects(storage.getAsset('a'), /больше не относится/);
  show('a');
  assert.equal((await storage.getAsset('a')).blob, first.blob);
  assert.deepEqual(requests, ['a', 'b']);
  show('a', 'replacement');
  assert.notEqual((await storage.getAsset('a')).blob, first.blob);
  show('a', 'replacement', 'placeholder');
  assert.equal((await storage.getAsset('a')).blob, undefined);
  assert.deepEqual(requests, ['a', 'b', 'a']);
});

test('reserve the byte budget for recently visited files and always keep the active scene', async t => {
  const { storage, requests, show } = playerFiles(t, 3);
  for (const id of ['aa', 'b', 'aa', 'c', 'aa', 'b', 'large', 'large']) {
    show(id);
    assert.equal(await (await storage.getAsset(id)).blob.text(), id);
  }
  assert.deepEqual(requests, ['aa', 'b', 'c', 'b', 'large']);
});

test('a late response from the previous scene cannot fill the cache after cancellation', async t => {
  const { storage, show } = playerFiles(t);
  const gate = Promise.withResolvers();
  globalThis.fetch.mock.mockImplementationOnce(async () => gate.promise);
  show('a');
  const pending = storage.getAsset('a');
  show('b');
  gate.resolve(new Response('stale'));
  await assert.rejects(pending);
  show('a');
  assert.equal(await (await storage.getAsset('a')).blob.text(), 'a');
});

test('GLB and ZIP are reused only when the current snapshot authorizes them', async t => {
  const { storage, requests } = playerFiles(t);
  const model = project(), scene = makeScene('Game', { perspective: 'package', packageId: 'zip' });
  const game = { version: 1, activeId: scene.id, scenes: [scene] };
  for (let i = 0; i < 2; i++) {
    storage.update([{ id: 'file', hash: 'mesh', delivery: 'compact' }], model);
    await storage.getAsset('file');
    storage.update([{ id: 'zip', hash: 'archive' }], game);
    await assert.rejects(storage.getAsset('file'), /больше не относится/);
    await storage.getAsset('zip');
  }
  assert.deepEqual(requests, ['file', 'zip']);
});

test('leaving ends pending downloads and a new connection starts with an empty cache', async t => {
  const { storage, show } = playerFiles(t);
  show('a'); await storage.getAsset('a'); show('b');
  const gate = Promise.withResolvers();
  globalThis.fetch.mock.mockImplementation(async () => gate.promise);
  const pending = storage.getAsset('b');
  storage.dispose();
  gate.resolve(new Response('late'));
  await assert.rejects(pending);
  show('a');
  await assert.rejects(storage.getAsset('a'));
  assert.deepEqual(await storage.listAssets(), []);
  const other = playerFiles(t);
  other.show('a'); await other.storage.getAsset('a');
  assert.deepEqual(other.requests, ['a']);
});

test('transient disconnection preserves the cache but permanent socket closure clears it', async t => {
  const WebSocket = globalThis.WebSocket;
  globalThis.WebSocket = class { close() {} };
  t.after(() => { globalThis.WebSocket = WebSocket; });
  t.mock.method(globalThis, 'fetch', async () => new Response('asset'));
  for (const code of [4001, 4002, 4004]) {
    const connection = new RoomConnection({ base: 'http://localhost', id: 'r' },
      { session: { role: 'player' }, project: project(), assets: [{ id: 'file', hash: 'model' }] });
    t.after(() => connection.dispose());
    connection.connect();
    const first = await connection.storage.getAsset('file');
    connection.ws.onclose({ code: 1006 });
    assert.equal(await connection.storage.getAsset('file'), first);
    connection.ws.onclose({ code });
    assert.deepEqual(await connection.storage.listAssets(), []);
    await assert.rejects(connection.storage.getAsset('file'));
  }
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
