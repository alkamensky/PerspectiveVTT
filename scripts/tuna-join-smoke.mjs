import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { WebSocket } from 'ws';
import { makeScene } from '../src/core/project.js';
import { invitationURL } from '../src/network/invitations.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const runtime = process.argv.includes('--game') ? resolve(root, 'game/resources/app') : root;
const baseline = process.argv.includes('--baseline');
const { createRoomServer } = await import(pathToFileURL(join(runtime, 'server/rooms.mjs')));
const shots = resolve(root, 'artifacts/tuna-join');
await mkdir(shots, { recursive: true });
const directory = await mkdtemp(join(tmpdir(), 'pvtt-join-'));
const room = await createRoomServer({ root: runtime, directory, host: '127.0.0.1', port: 0 });
const local = 'http://127.0.0.1:' + room.port, origin = 'https://test-table.a.2na.am';
const blocked = [], received = [], errors = [], sockets = new Set();
let browser, outage = false;
try {
  const scene = makeScene('Тестовая карта', { perspective: '2d', imageId: 'test-map', cols: 16, rows: 10 });
  const project = { version: 1, activeId: scene.id, scenes: [scene] };
  const create = await fetch(local + '/api/rooms', { method: 'POST', headers: { Authorization: 'Bearer ' + room.adminKey }, body: JSON.stringify({ project }) });
  assert.equal(create.status, 201);
  const owner = await create.json();
  const map = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aY/8AAAAASUVORK5CYII=', 'base64');
  const sent = await fetch(local + '/api/rooms/' + owner.id + '/assets/test-map', {
    method: 'POST', body: map, headers: { Authorization: 'Bearer ' + owner.token, 'X-Hollowtable-Asset': encodeURIComponent(JSON.stringify({ kind: 'image', name: 'test.png' })) },
  });
  assert.ok(sent.ok);
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge', args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
  const player = await browser.newPage({ viewport: { width: 1200, height: 800 }, serviceWorkers: 'block' });
  player.setDefaultTimeout(15000);
  player.on('pageerror', e => errors.push(e.name));
  // Simulate an already confirmed visit. The browser sends the cookie with
  // navigation, but fetch with credentials omitted must use Tuna's API header.
  await player.context().addCookies([{ name: 'test-confirmed', value: 'yes', url: origin }]);
  await player.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    const headers = await req.allHeaders(), path = url.pathname;
    const action = path.includes('/assets/') ? 'asset' : path.split('/').pop();
    if (path.startsWith('/api/rooms/')) {
      const confirmed = headers.cookie?.includes('test-confirmed=yes') || headers['tuna-skip-browser-warning'];
      if (!confirmed || outage) {
        blocked.push(action);
        return route.fulfill({ status: outage ? 502 : 200, contentType: 'text/html', body: '<html>Temporary proxy page</html>' });
      }
      received.push(action);
    }
    const result = await fetch(local + path + url.search, {
      method: req.method(), body: req.postDataBuffer() || undefined,
      headers: { ...(headers.authorization ? { Authorization: headers.authorization } : {}) },
    });
    await route.fulfill({ status: result.status, contentType: result.headers.get('content-type') || 'application/octet-stream', body: Buffer.from(await result.arrayBuffer()) });
  });
  await player.routeWebSocket(origin.replace('https:', 'wss:') + '/socket', endpoint => {
    const ws = new WebSocket(local + '/socket');
    sockets.add(ws);
    endpoint.onMessage(data => {
      if (ws.readyState === WebSocket.OPEN) ws.send(data);
      else if (ws.readyState === WebSocket.CONNECTING) ws.once('open', () => ws.send(data));
    });
    ws.on('message', data => endpoint.send(data.toString()));
    ws.on('close', () => sockets.delete(ws));
    ws.on('error', () => errors.push('WebSocket'));
    endpoint.onClose(() => ws.close());
  });
  const panel = player.locator('#room-join-backdrop section');
  const shot = name => panel.screenshot({ path: join(shots, name + '.png'), mask: [player.locator('#room-invite-key')], maskColor: '#3a556d' });
  await player.goto(invitationURL(origin, owner.id, owner.inviteToken));
  await player.locator('#room-player-name').fill('Тестовый игрок');
  await shot(baseline ? '01-form' : '03-form');
  const submit = () => player.locator('#room-join-submit').click();
  const message = player.locator('#room-join-status');
  if (baseline) {
    await submit();
    await message.filter({ hasText: 'Unexpected token' }).waitFor();
    await shot('02-before');
    assert.deepEqual(blocked, ['join']);
    console.log('Reproduced HTML instead of JSON on the initial join request.');
  } else {
    outage = true;
    await submit();
    await message.filter({ hasText: '502' }).waitFor();
    await shot('04-proxy-error');
    outage = false;
    await submit();
    const ready = async () => {
      await player.waitForFunction(() => document.getElementById('active-title')?.textContent === 'Тестовая карта'
        && document.getElementById('network-indicator')?.textContent === 'В комнате'
        && window.BABYLON?.EngineStore.Instances.some(e => e.scenes.some(s => s.getMeshByName('floor')?.material.diffuseTexture?.isReady())));
    };
    await ready();
    assert.ok(!new URL(player.url()).hash);
    await player.screenshot({ path: join(shots, '05-connected.png') });
    await player.reload();
    await ready();
    assert.deepEqual(blocked, ['join']);
    assert.equal(received.filter(x => x === 'join').length, 1);
    assert.ok(received.includes('session'));
    assert.equal(received.filter(x => x === 'asset').length, 2);
    assert.deepEqual(errors, []);
    console.log('Verified proxy failure, join, live WebSocket, map transfer and session resume after reload.');
  }
} finally {
  await browser?.close();
  for (const ws of sockets) ws.terminate();
  await room.close();
  await rm(directory, { recursive: true, force: true });
}
