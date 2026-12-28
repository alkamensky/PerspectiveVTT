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
test('undo uses the authenticated member, reverses one gesture by delta and protects newer changes', async t => {
  const f = await start(t), initial = project(), scene = initial.scenes[0];
  const owner = (await f.call('/api/rooms', f.service.adminKey, { project: initial })).data;
  const player = (await f.call('/api/rooms/' + owner.id + '/join', null, { inviteToken: owner.inviteToken })).data;
  const gm = await socket(f.base, owner.id, owner.token), p = await socket(f.base, owner.id, player.token);
  t.after(() => { gm.ws.terminate(); p.ws.terminate(); });
  for (const client of [gm, p]) await client.next(m => m.type === 'snapshot');
  const sceneId = scene.id, id = scene.figures[0].id;
  let seq = 0;
  async function send(client, message, expect = 'ack') {
    const key = 'undo-' + (++seq);
    client.ws.send(JSON.stringify({ id: key, ack: true, sceneId, ...message }));
    const response = await client.next(m => m.id === key);
    assert.equal(response.type, expect, response.message);
    return response;
  }
  const action = (client, op, step) => send(client, { type: 'operations', step, operations: [{ sceneId, ...op }] });
  const move = (client, x, step) => action(client, { scope: 'figure', id, patch: { position: { x, y: 0, z: .5 } } }, step);
  const piece = () => f.service.rooms.get(owner.id).project.scenes[0].figures.find(item => item.id === id);
  await move(p, 1.5, 1);
  await move(p, 2.5, 1);
  await send(gm, { type: 'undo', from: player.session.playerId }, 'error');
  assert.equal(piece().position.x, 2.5);
  await action(gm, { scope: 'figure', id, patch: { name: 'Renamed' } }, 1);
  const done = await send(p, { type: 'undo', from: owner.session.playerId, patch: { name: 'Spoofed' } });
  const packet = await gm.next(m => m.type === 'patch' && m.revision === done.revision);
  assert.equal(packet.operations.length, 1);
  assert.deepEqual(packet.operations[0].patch, { position: scene.figures[0].position });
  assert.equal(piece().name, 'Renamed');
  await send(p, { type: 'undo' }, 'error');
  await move(p, 3.5, 2);
  await move(gm, 4.5, 2);
  const conflict = await send(p, { type: 'undo' }, 'error');
  assert.match(conflict.message, /Чужие изменения/);
  assert.equal(piece().position.x, 4.5);
  const record = structuredClone(piece());
  await action(p, { scope: 'figure.remove', id }, 3);
  assert.equal(piece(), undefined);
  await send(p, { type: 'undo' });
  assert.deepEqual(piece(), record);
  const copy = makeFigure('stock', 'Copy', { x: .5, y: 0, z: 2.5 }, 'model');
  await action(gm, { scope: 'figure.add', value: copy }, 3);
  await send(gm, { type: 'undo' });
  assert.equal(f.service.rooms.get(owner.id).project.scenes[0].figures.some(item => item.id === copy.id), false);
});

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

test('table profiles and marks are authenticated, scene scoped and persistent, signals and selections are transient', async t => {
  const f = await start(t), p = project(), sceneId = p.activeId;
  const second = makeScene('Next'); p.scenes.push(second);
  const owner = (await f.call('/api/rooms', f.service.adminKey, { project: p })).data;
  const guest = async name => (await f.call(`/api/rooms/${owner.id}/join`, null, { inviteToken: owner.inviteToken, name })).data;
  const one = await guest('Первый'), two = await guest('Второй');
  const gm = await socket(f.base, owner.id, owner.token), a = await socket(f.base, owner.id, one.token);
  const send = (peer, data) => peer.ws.send(JSON.stringify({ sceneId, ...data }));
  const next = (peer, type) => peer.next(m => m.type === type);
  await next(a, 'snapshot');
  send(a, { type: 'profile', name: 'Белый', color: '#ffffff' });
  assert.match((await next(a, 'error')).message, /палитры/);
  send(a, { type: 'profile', name: '  Ива  ', color: '#42e5a1', role: 'gm', id: owner.session.playerId });
  const members = (await next(gm, 'members')).members;
  assert.deepEqual(members.find(m => m.role === 'player'), { id: one.session.playerId, name: 'Ива', role: 'player', color: '#42e5a1' });
  assert.equal(members.find(m => m.role === 'gm').color, '#ffffff');
  send(gm, { type: 'selection', id: p.scenes[0].figures[1].id });
  assert.equal((await next(a, 'selection')).id, null);
  const end = { x: 2, y: 0, z: 1 }, startPoint = { x: 0, y: 0, z: 0 };
  send(a, { type: 'signal', kind: 'cells', start: startPoint, end, from: 'fake' });
  assert.deepEqual(await next(gm, 'signal'), { type: 'signal', sceneId, from: one.session.playerId, kind: 'cells', start: startPoint, end });
  send(a, { type: 'signal', kind: null });
  assert.equal((await next(gm, 'signal')).kind, null);
  send(a, { type: 'mark', kind: 'pen', points: [{ x: null, y: 0, z: 0 }] });
  await next(a, 'error');
  send(a, { type: 'mark', kind: 'arrow', points: [startPoint, end], name: 'ГМ', color: '#ffffff' });
  const { mark } = await next(gm, 'mark');
  assert.equal(mark.name, 'Ива'); assert.equal(mark.color, '#42e5a1');
  send(a, { type: 'selection', id: p.scenes[0].figures[0].id });
  await next(gm, 'selection');
  const b = await socket(f.base, owner.id, two.token);
  const initial = await next(b, 'snapshot');
  assert.equal(initial.revision, 0);
  assert.deepEqual(initial.table.marks, [mark]);
  assert.deepEqual(initial.table.selections, [[one.session.playerId, p.scenes[0].figures[0].id]]);
  send(gm, { type: 'selection', id: p.scenes[0].figures[0].id });
  const secondSelection = await next(b, 'selection');
  assert.equal(secondSelection.from, owner.session.playerId);
  assert.equal(secondSelection.id, p.scenes[0].figures[0].id);
  assert.deepEqual(await a.next(m => m.type === 'selection' && m.id && m.from === owner.session.playerId), secondSelection);
  assert.deepEqual(await gm.next(m => m.type === 'selection' && m.id && m.from === owner.session.playerId), secondSelection);
  send(b, { type: 'erase', id: mark.id });
  await next(b, 'error');
  send(gm, { type: 'operations', id: 'switch', operations: [{ scope: 'project', patch: { activeId: second.id } }] });
  assert.deepEqual((await next(b, 'table')).marks, []);
  send(gm, { type: 'operations', id: 'back', operations: [{ scope: 'project', patch: { activeId: sceneId } }] });
  const restored = await next(b, 'table');
  assert.deepEqual(restored.marks, [mark]); assert.deepEqual(restored.selections, []);
  const saved = JSON.parse(await readFile(join(f.directory, owner.id, 'room.json'), 'utf8'));
  assert.equal(saved.members.find(m => m.id === one.session.playerId).name, 'Ива');
  assert.deepEqual(saved.marks, [mark]);
  assert.equal('selections' in saved || 'signals' in saved, false);
  send(gm, { type: 'erase', id: mark.id });
  assert.equal((await next(a, 'erase')).id, mark.id);
});
