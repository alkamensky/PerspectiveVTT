import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { makeScene } from '../src/core/project.js';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
const runtime = process.argv.includes('--game') ? join(root, 'game/resources/app') : root;
const { createLocalServer } = await import(pathToFileURL(join(runtime, 'server/local.mjs')));
const shots = resolve(root, 'artifacts/invite-methods');
await mkdir(shots, { recursive: true });
const dir = await mkdtemp(join(tmpdir(), 'pvtt-invitations-'));
const server = await createLocalServer({ root: runtime, env: {
  PORT: '0', ROOM_PORT: '0', ROOM_HOST: '127.0.0.1', HOLLOWTABLE_EXTERNAL_CHECK: '0',
  HOLLOWTABLE_ASSETS: join(dir, 'assets'), HOLLOWTABLE_ROOMS: join(dir, 'rooms'),
} });
let browser;
try {
  const scene = makeScene('Тестовый стол', { perspective: '2d', cols: 16, rows: 10 });
  assert.ok((await fetch(server.url + '/api/library/project', { method: 'PUT', body: JSON.stringify({ version: 1, activeId: scene.id, scenes: [scene] }) })).ok);
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge' });
  const gm = await browser.newPage({ viewport: { width: 1360, height: 900 } });
  gm.setDefaultTimeout(10000);
  const errors = [], calls = [];
  gm.on('pageerror', e => errors.push(e.message));
  const setup = await (await fetch(server.url + '/api/multiplayer/setup')).json();
  const loopback = setup.url;
  let active = {}, fail = true;
  setup.hosting.localOnly = false;
  setup.hosting.lanURLs = ['http://192.168.10.1:30000', loopback];
  setup.hosting.zeroTierURLs = [];
  await gm.route('**/api/multiplayer/setup', route => route.fulfill({ json: setup }));
  await gm.route('**/api/multiplayer/internet', route => { errors.push('Unexpected UPnP'); return route.abort(); });
  await gm.route('**/api/multiplayer/tunnel', async route => {
    const { action, provider } = route.request().postDataJSON();
    if (action !== 'status') calls.push(action);
    if (action === 'start') {
      if (fail) return route.fulfill({ status: 400, json: { error: 'Туннель не прошёл проверку HTTPS и WebSocket.' } });
      active = { provider, origin: 'https://table.example' };
    }
    if (action === 'stop') active = {};
    return route.fulfill({ json: active });
  });
  const el = id => gm.locator('#network-' + id);
  const photo = name => gm.locator('#network-backdrop section').screenshot({
    path: join(shots, name + '.png'), mask: [gm.locator('#network-invite:visible,#network-lan-invite:visible')], maskColor: '#3a556d',
  });
  await gm.goto(server.url);
  // The HUD is present before async startup attaches the room controls.
  await gm.waitForFunction(name => document.getElementById('active-title')?.textContent === name &&
    typeof document.getElementById('open-network')?.onclick === 'function', scene.name, { timeout: 30000 });
  await gm.locator('#open-network').click();
  await el('create:enabled').waitFor();
  if (process.argv.includes('--baseline')) {
    await photo('01-before');
  } else {
    const select = method => gm.locator('label[for="method-' + method + '"]').click();
    await photo('02-methods');
    await select('zerotier');
    await el('create').click();
    await el('method-status').filter({ hasText: 'ZeroTier' }).waitFor();
    assert.ok(await el('create-form').isVisible());
    await photo('03-no-adapter');
    await select('vps');
    await el('vps-origin').fill('https://table.example');
    await el('vps-ssh').fill('gm@host.example');
    await photo('04-vps');
    await select('cloudflare');
    await el('create').click();
    await el('method-status').filter({ hasText: 'WebSocket' }).waitFor();
    await photo('05-error');
    await select('tuna');
    await photo('06-tuna');
    fail = false;
    await el('create').click();
    await el('connected').waitFor();
    assert.equal(new URL(await el('invite').inputValue()).origin, 'https://table.example');
    assert.ok(await el('lan-row').isHidden());
    await photo('07-invite');
    const originalRoom = new URL(await el('invite').inputValue()).searchParams.get('room');
    await el('tunnel-toggle').click();
    await gm.waitForFunction(() => document.querySelector('#network-copy-invite').disabled);
    assert.equal(await el('invite').inputValue(), '');
    await el('tunnel-toggle').click();
    await gm.waitForFunction(() => !document.querySelector('#network-copy-invite').disabled);
    assert.equal(new URL(await el('invite').inputValue()).searchParams.get('room'), originalRoom);
    await el('leave').evaluate(button => button.click());
    await el('create-form').waitFor();
    assert.deepEqual(calls, ['start','start','stop','start','stop']);
    setup.hosting.zeroTierURLs = [loopback];
    await select('zerotier');
    await el('resume').click();
    await el('connected').waitFor();
    const url = await el('invite').inputValue();
    assert.equal(new URL(url).searchParams.get('room'), originalRoom);
    assert.equal(new URL(url).origin, loopback);
    assert.ok(await el('lan-row').isHidden());
    const player = await browser.newPage();
    await player.goto(url);
    await player.locator('#room-player-name').fill('Игрок');
    await player.locator('#room-join-submit').click();
    await el('members').filter({ hasText: 'Игрок' }).waitFor();
    await photo('08-player');
    gm.on('dialog', dialog => dialog.accept());
    await el('close-room').click();
    await el('create-form').waitFor();
    assert.deepEqual(errors, []);
    console.log('Verified method selection, errors, tunnel lifecycle with simulated provider, loopback player and room closure.');
  }
} finally {
  await browser?.close();
  await server.close();
  await rm(dir, { recursive: true, force: true });
}
