import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { createRoomServer } from '../server/rooms.mjs';
import { makeScene, makeFigure } from '../src/core/project.js';

async function start(t) {
  const directory = await mkdtemp(join(tmpdir(), 'hollowtable-rooms-test-'));
  const options = { root: fileURLToPath(new URL('../', import.meta.url)), directory, port: 0, host: '127.0.0.1' };
  const service = await createRoomServer(options);
  t.after(async () => { await service.close(); if (!resolve(directory).startsWith(resolve(tmpdir()) + sep)) throw new Error('Unexpected path'); await rm(directory, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${service.port}`;
  const call = async (path, token, body, method = body ? 'POST' : 'GET') => {
    const response = await fetch(base + path, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  return { service, options, base, call, directory };
}
function project() {
  const scene = makeScene('Online'); scene.figures = [makeFigure('stock', 'Public', { x: .5, y: 0, z: .5 }, 'model'), { ...makeFigure('stock', 'Hidden', { x: 2.5, y: 0, z: .5 }, 'private-model'), visible: false }];
  return { version: 1, activeId: scene.id, scenes: [scene], extensionPrivateData: { password: 'secret' } };
}
async function socket(base, id, token) {
  const ws = new WebSocket(base.replace('http:', 'ws:') + '/socket');
  const messages = [], waiting = [];
  ws.on('message', bytes => { const data = JSON.parse(bytes); messages.push(data); for (const fn of [...waiting]) fn(); });
  ws.on('error', () => {});
  const next = predicate => new Promise((resolve, reject) => {
    const check = () => { const index = messages.findIndex(predicate); if (index < 0) return; clearTimeout(timer); waiting.splice(waiting.indexOf(check), 1); resolve(messages.splice(index, 1)[0]); };
    const timer = setTimeout(() => { waiting.splice(waiting.indexOf(check), 1); reject(new Error('Missing WS message: ' + JSON.stringify(messages))); }, 5000);
    waiting.push(check); check();
  });
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  ws.send(JSON.stringify({ type: 'auth', roomId: id, token, role: 'gm' }));
  return { ws, next };
}
test('room owner key creates rooms, invitation grants player only and public server exposes no private files/API', async t => {
  const f = await start(t), p = project();
  assert.equal((await f.call('/api/rooms', 'wrong', { project: p })).status, 403);
  const owner = (await f.call('/api/rooms', f.service.adminKey, { project: p })).data;
  const bad = await f.call(`/api/rooms/${owner.id}/join`, null, { inviteToken: 'wrong' }); assert.equal(bad.status, 403);
  const joined = (await f.call(`/api/rooms/${owner.id}/join`, null, { inviteToken: owner.inviteToken, role: 'gm', name: 'Player' })).data;
  assert.equal(joined.session.role, 'player'); assert.equal(joined.project.scenes[0].figures.length, 1); assert.equal(joined.project.extensionPrivateData, undefined);
  assert.equal((await f.call(`/api/rooms/${owner.id}`, joined.token, null, 'DELETE')).status, 403);
  for (const path of ['/api/library/project', '/api/multiplayer/setup', '/api/multiplayer/internet', '/server/rooms.mjs', '/package.json', '/src/%2e%2e%2fserver/rooms.mjs', '/sdk/%2e%2e%2fpackage.json']) assert.equal((await fetch(f.base + path)).status, 404, path);
  assert.equal((await fetch(f.base + '/src/app.js')).status, 200);
  for (const [path, mime] of [['/hud.css', 'text/css'], ['/src/ui/icons.svg', 'image/svg+xml']]) {
    const response = await fetch(f.base + path);
    assert.equal(response.status, 200, `Player HUD resource: ${path}`);
    assert.equal(response.headers.get('content-type'), mime);
    assert.ok((await response.text()).length > 0);
  }
});

test('an occupied game port rejects cleanly instead of emitting an unhandled ws error', async t => {
  const f = await start(t);
  await assert.rejects(createRoomServer({ ...f.options, port: f.service.port }), e => e.code === 'EADDRINUSE');
  assert.equal((await fetch(f.base + '/api/rooms/status')).status, 200);
});

test('default room binding serves IPv4 and IPv6 on the same direct game port', async t => {
  const f = await start(t);
  const service = await createRoomServer({ ...f.options, host: '::' }); t.after(() => service.close());
  assert.equal((await fetch(`http://127.0.0.1:${service.port}/api/rooms/status`)).status, 200);
  if (service.host !== '::') { t.diagnostic('IPv6 unavailable: IPv4 fallback verified'); return; }
  try { assert.equal((await fetch(`http://[::1]:${service.port}/api/rooms/status`)).status, 200); }
  catch (e) {
    if (!['EACCES', 'ENETUNREACH', 'EHOSTUNREACH'].includes(e.cause?.code)) throw e;
    t.skip(`System blocks IPv6 loopback (${e.cause.code}); IPv4 on dual-stack binding passed`);
  }
});
test('WebSocket validates actual role, broadcasts deltas, deduplicates retries and persists state across restart', async t => {
  const f = await start(t), p = project(), scene = p.scenes[0], figure = scene.figures[0];
  const owner = (await f.call('/api/rooms', f.service.adminKey, { project: p })).data;
  const player = (await f.call(`/api/rooms/${owner.id}/join`, null, { inviteToken: owner.inviteToken })).data;
  const a = await socket(f.base, owner.id, owner.token), b = await socket(f.base, owner.id, player.token);
  t.after(() => { a.ws.terminate(); b.ws.terminate(); });
  assert.equal((await b.next(m => m.type === 'snapshot')).session.role, 'player');
  await a.next(m => m.type === 'snapshot');
  const update = { type: 'operations', id: 'retry-safe', operations: [{ scope: 'figure', sceneId: scene.id, id: figure.id, patch: { position: { x: 4.2, y: 0, z: 3.2 } } }] };
  b.ws.send(JSON.stringify(update)); await b.next(m => m.type === 'ack' && m.id === update.id);
  const patch = await a.next(m => m.type === 'patch' && m.operations.some(op => op.id === figure.id));
  assert.equal(patch.operations.find(op => op.id === figure.id).patch.position.x, 4.5);
  b.ws.send(JSON.stringify(update)); const retry = await b.next(m => m.type === 'ack' && m.id === update.id); assert.equal(retry.revision, 1);
  b.ws.send(JSON.stringify({ type: 'operations', id: 'deny', operations: [{ scope: 'project', patch: { extensionPrivateData: { stolen: true } } }] }));
  assert.ok((await b.next(m => m.type === 'error' && m.id === 'deny')).message);
  a.ws.terminate(); b.ws.terminate(); await f.service.close();
  const restart = await createRoomServer(f.options); t.after(() => restart.close());
  const response = await fetch(`http://127.0.0.1:${restart.port}/api/rooms/${owner.id}/session`, { headers: { Authorization: `Bearer ${owner.token}` } });
  const restored = await response.json(); assert.equal(restored.project.scenes[0].figures[0].position.x, 4.5); assert.equal(restored.revision, 1); assert.equal(restart.adminKey, f.service.adminKey);
});
test('asset uploads stream to managed storage, are authenticated and filtered by current visibility', async t => {
  const f = await start(t), p = project();
  const owner = (await f.call('/api/rooms', f.service.adminKey, { project: p })).data;
  const player = (await f.call(`/api/rooms/${owner.id}/join`, null, { inviteToken: owner.inviteToken })).data;
  for (const id of ['model', 'private-model']) {
    const response = await fetch(`${f.base}/api/rooms/${owner.id}/assets/${id}`, { method: 'POST', headers: { Authorization: `Bearer ${owner.token}`, 'X-Hollowtable-Asset': encodeURIComponent(JSON.stringify({ name: 'model.glb', kind: 'figure' })) }, body: new Uint8Array(10000).fill(23) }); assert.equal(response.status, 200);
  }
  const response = await fetch(`${f.base}/api/rooms/${owner.id}/assets/model`, { headers: { Authorization: `Bearer ${player.token}` } });
  assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'no-store'); assert.equal((await response.arrayBuffer()).byteLength, 10000);
  assert.equal((await fetch(`${f.base}/api/rooms/${owner.id}/assets/private-model`, { headers: { Authorization: `Bearer ${player.token}` } })).status, 403);
  assert.equal((await fetch(`${f.base}/api/rooms/${owner.id}/assets/model`)).status, 401);
  assert.ok(JSON.parse(await readFile(join(f.directory, owner.id, 'room.json'), 'utf8')).assets.model.hash);
  assert.equal((await f.call(`/api/rooms/${owner.id}`, owner.token, null, 'DELETE')).status, 200);
  assert.equal((await f.call(`/api/rooms/${owner.id}/session`, player.token)).status, 404);
});

test('players request the current GM camera on entry and scene changes; only the GM can publish it', async t => {
  const f = await start(t), p = project();
  const owner = (await f.call('/api/rooms', f.service.adminKey, { project: p })).data;
  const a = await socket(f.base, owner.id, owner.token); await a.next(m => m.type === 'snapshot');
  const player = (await f.call(`/api/rooms/${owner.id}/join`, null, { inviteToken: owner.inviteToken })).data;
  const b = await socket(f.base, owner.id, player.token); await b.next(m => m.type === 'snapshot');
  t.after(() => { a.ws.terminate(); b.ws.terminate(); });
  assert.equal((await a.next(m => m.type === 'camera-request')).sceneId, p.activeId);
  const camera = { perspective: '3d', position: { x: 8, y: 10, z: -12 }, rotation: { x: .5, y: 2.8, z: 0 } };
  a.ws.send(JSON.stringify({ type: 'camera', sceneId: p.activeId, camera }));
  assert.deepEqual((await b.next(m => m.type === 'camera')).camera, camera);
  b.ws.send(JSON.stringify({ type: 'camera', sceneId: p.activeId, camera }));
  assert.match((await b.next(m => m.type === 'error')).message, /ГМ/);
  a.ws.send(JSON.stringify({ type: 'camera', sceneId: p.activeId, camera: { ...camera, position: { x: 'bad', y: 1, z: 2 } } }));
  assert.ok((await a.next(m => m.type === 'error')).message);
  const next = makeScene('New scene');
  a.ws.send(JSON.stringify({ type: 'operations', id: 'scene-camera', operations: [{ scope: 'scene.add', value: next }, { scope: 'project', patch: { activeId: next.id } }] }));
  await a.next(m => m.type === 'ack' && m.id === 'scene-camera');
  assert.equal((await a.next(m => m.type === 'camera-request' && m.sceneId === next.id)).sceneId, next.id);
});
