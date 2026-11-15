import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, readFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeScene, makeFigure } from '../src/core/project.js';
import { normalizeBase } from '../src/core/bases.js';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = new URL('../', import.meta.url);
const temporary = await mkdtemp(join(tmpdir(), 'hollowtable-multiplayer-'));
const localURL = 'http://127.0.0.1:5205';
const server = spawn(process.execPath, ['server.mjs'], { cwd: fileURLToPath(root), env: { ...process.env, PORT: '5205', ROOM_PORT: '5206', ROOM_HOST: '127.0.0.1', HOLLOWTABLE_ASSETS: temporary, HOLLOWTABLE_ROOMS: join(temporary, 'rooms') }, stdio: 'pipe', windowsHide: true });
let output = ''; server.stdout.on('data', c => { output += c; }); server.stderr.on('data', c => { output += c; });
let browser;
async function ready() { for (let i = 0; i < 50; i++) { try { if ((await fetch(localURL)).ok) return; } catch {} await new Promise(resolve => setTimeout(resolve, 150)); } throw new Error(output); }
try {
  await ready();
  const scene = makeScene('Общая сцена'), second = makeScene('Следующая сцена');
  const visible = makeFigure('glb', 'Общий мех', { x: 1.5, y: 0, z: 2.5 }, 'model-visible');
  visible.base = normalizeBase({ textureId: 'base-texture' }); scene.config.imageId = 'map-image';
  const hidden = { ...makeFigure('glb', 'СЕКРЕТНЫЙ БОСС', { x: 4.5, y: 0, z: 2.5 }, 'model-secret'), visible: false };
  scene.figures = [visible, hidden]; second.figures = [makeFigure('stock', 'Следующий противник', { x: .5, y: 0, z: .5 })];
  const project = { version: 1, activeId: scene.id, scenes: [scene, second], extensionPrivateData: { 'org.secret': { password: 'НЕ ОТПРАВЛЯТЬ' } } };
  const model = await readFile(new URL('examples/demo-animated-robot.glb', root));
  for (const id of ['model-visible', 'model-secret']) {
    const response = await fetch(localURL + '/api/library/assets?preserveId=1', { method: 'POST', headers: { 'X-Hollowtable-Asset': encodeURIComponent(JSON.stringify({ id, name: `${id}.glb`, kind: 'figure' })) }, body: model }); assert.equal(response.ok, true);
  }
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aY/8AAAAASUVORK5CYII=', 'base64');
  for (const [id, kind] of [['map-image', 'image'], ['base-texture', 'texture']]) {
    assert.equal((await fetch(localURL + '/api/library/assets?preserveId=1', { method: 'POST', headers: { 'X-Hollowtable-Asset': encodeURIComponent(JSON.stringify({ id, name: id + '.png', kind })) }, body: image })).ok, true);
  }
  assert.equal((await fetch(localURL + '/api/library/project', { method: 'PUT', body: JSON.stringify(project) })).ok, true);
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
  const gmContext = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  const gm = await gmContext.newPage(); const errors = [];
  const setup = await (await fetch(localURL + '/api/multiplayer/setup')).json();
  const lanSetup = { ...setup, hosting: { ...setup.hosting, localOnly: false, lanURLs: ['http://192.168.50.20:5206'] } };
  const mappedSetup = { ...setup, hosting: { ...lanSetup.hosting, publicURL: 'http://8.8.8.8:5206', ipv6URLs: ['http://[2a01:1234:5678::2]:5206'], internetURLs: ['http://8.8.8.8:5206', 'http://[2a01:1234:5678::2]:5206'], status: 'mapped', message: 'Роутер настроен.', externalCheck: { status: 'confirmed', selectedURL: 'http://8.8.8.8:5206', results: [{ url: 'http://8.8.8.8:5206', status: 'confirmed' }, { url: 'http://[2a01:1234:5678::2]:5206', status: 'unknown' }] } } };
  let advertisedSetup = lanSetup, networkOpenAttempts = 0;
  await gm.route('**/api/multiplayer/setup', route => route.fulfill({ json: advertisedSetup }));
  await gm.route('**/api/multiplayer/internet', route => { networkOpenAttempts++; advertisedSetup = mappedSetup; return route.fulfill({ json: mappedSetup }); });
  gm.on('pageerror', e => errors.push('GM: ' + e.message));
  await gm.goto(localURL); await gm.getByText('Общая сцена', { exact: true }).first().waitFor();
  await gm.locator('#open-network').click(); await gm.locator('#network-create:enabled').waitFor();
  assert.equal(await gm.locator('#network-remote').isVisible(), false);
  assert.equal(await gm.locator('#network-mode').isVisible(), false);
  assert.equal(await gm.locator('#network-internet').isVisible(), false);
  assert.equal(await gm.locator('#network-create').textContent(), 'Открыть для сети');
  await gm.locator('#network-opening-options > summary').click();
  await gm.locator('#network-mode').selectOption('remote');
  assert.equal(await gm.locator('#network-remote').isVisible(), true);
  await gm.locator('#network-mode').selectOption('local');
  assert.equal(await gm.locator('#network-remote').isVisible(), false);
  await gm.locator('#network-opening-options > summary').click();
  // A loopback-bound test server must never advertise a fake LAN address.
  assert.deepEqual(setup.hosting.lanURLs, []);
  assert.equal((await fetch(localURL + '/api/multiplayer/internet')).status, 405);
  assert.equal((await fetch(localURL + '/api/multiplayer/internet', { method: 'POST', headers: { Origin: 'https://evil.example' } })).status, 403);
  await gm.locator('#network-advanced > summary').click();
  await gm.locator('#network-copy-diagnostics').click();
  await gm.waitForFunction(() => document.getElementById('network-diagnostics').value.length > 0);
  const diagnostic = JSON.parse(await gm.locator('#network-diagnostics').inputValue());
  assert.equal(diagnostic.hosting.port, 5206); assert.equal(JSON.stringify(diagnostic).includes(setup.key), false);
  await gm.locator('#network-advanced > summary').click();
  await gm.screenshot({ path: fileURLToPath(new URL('artifacts/network-open.png', root)) });
  await gm.locator('#network-create').click(); await gm.locator('#network-connected').waitFor({ state: 'visible' });
  await gm.waitForFunction(() => document.getElementById('network-invite').value.startsWith('http://8.8.8.8:5206/'));
  assert.equal(networkOpenAttempts, 1);
  await gm.getByText('Материалы текущей сцены переданы.', { exact: true }).waitFor();
  assert.match(await gm.locator('#network-invite').inputValue(), /^http:\/\/8\.8\.8\.8:5206\//);
  assert.equal(await gm.locator('#network-reachability').getAttribute('data-status'), 'confirmed');
  // A discovered address is still shown when the external check reports a closed port.
  advertisedSetup = { ...mappedSetup, hosting: { ...mappedSetup.hosting, externalCheck: { status: 'blocked', selectedURL: 'http://8.8.8.8:5206', results: [{ url: 'http://8.8.8.8:5206', status: 'blocked' }] } } };
  await gm.locator('#network-advanced > summary').click();
  await gm.locator('#network-copy-diagnostics').click();
  await gm.waitForFunction(() => document.getElementById('network-reachability').dataset.status === 'blocked');
  assert.equal(await gm.locator('#network-copy-invite').isEnabled(), true);
  assert.match(await gm.locator('#network-invite').inputValue(), /^http:\/\/8\.8\.8\.8:5206\//);
  assert.match(await gm.locator('#network-reachability').textContent(), /не смогла подключиться/);
  // ZeroTier adds a local invitation without replacing the internet invitation or checker.
  advertisedSetup = { ...advertisedSetup, hosting: { ...advertisedSetup.hosting, lanURLs: ['http://10.147.1.3:5206'], zeroTierURLs: ['http://10.147.1.3:5206'], diagnostics: { interfaces: [{ name: 'ZeroTier One', address: '10.147.1.3', family: 'IPv4' }] } } };
  await gm.locator('#network-copy-diagnostics').click();
  await gm.waitForFunction(() => document.getElementById('network-lan-invite').value.startsWith('http://10.147.1.3:5206/'));
  assert.match(await gm.locator('#network-invite').inputValue(), /^http:\/\/8\.8\.8\.8:5206\//);
  assert.equal(await gm.locator('#network-invite-label').textContent(), 'Приглашение через интернет');
  assert.equal(await gm.locator('#network-reachability').getAttribute('data-status'), 'blocked');
  assert.equal(await gm.locator('#network-lan-row').isVisible(), true);
  assert.match(await gm.locator('#network-lan-address option:checked').textContent(), /ZeroTier/);
  assert.equal(await gm.locator('#network-copy-lan').isEnabled(), true);
  assert.equal(await gm.locator('#network-copy-invite').isEnabled(), true);
  // A failed/absent WAN result must never turn a LAN address into the main invitation.
  advertisedSetup = lanSetup;
  await gm.locator('#network-copy-diagnostics').click();
  await gm.waitForFunction(() => document.getElementById('network-invite').value === '');
  assert.equal(await gm.locator('#network-copy-invite').isDisabled(), true);
  assert.match(await gm.locator('#network-reachability').textContent(), /Интернет-адрес не получен/);
  await gm.locator('#network-internet').click();
  await gm.waitForFunction(() => document.getElementById('network-invite').value.startsWith('http://8.8.8.8:5206/'));
  await gm.locator('#network-internet-address').selectOption('http://[2a01:1234:5678::2]:5206');
  assert.match(await gm.locator('#network-invite').inputValue(), /^http:\/\/\[2a01:1234:5678::2\]:5206\//);
  await gm.locator('#network-manual-address > summary').click();
  const beforeInvalidAddress = await gm.locator('#network-invite').inputValue();
  await gm.locator('#network-public-url').fill('http://203.0.113.24:5206'); await gm.locator('#network-apply-url').click();
  await gm.waitForFunction(() => document.getElementById('network-hosting-status').textContent.includes('TEST-NET'));
  assert.equal(await gm.locator('#network-invite').inputValue(), beforeInvalidAddress);
  await gm.locator('#network-public-url').fill('http://127.0.0.1:5206'); await gm.locator('#network-apply-url').click();
  assert.equal(await gm.locator('#network-reachability').getAttribute('data-status'), 'not-tested');
  const beforeResume = await gm.locator('#network-invite').inputValue();
  await gm.getByText('Действия с партией', { exact: true }).click();
  await gm.locator('#network-leave').click(); await gm.locator('#close-network').click();
  await gm.locator('#open-network').click(); await gm.locator('#network-resume').click();
  await gm.locator('#network-connected').waitFor({ state: 'visible' });
  assert.equal(await gm.locator('#network-invite').inputValue(), beforeResume);
  await gm.locator('#network-advanced > summary').click();
  await gm.getByText('Действия с партией', { exact: true }).click();
  await gm.screenshot({ path: fileURLToPath(new URL('artifacts/self-hosting.png', root)) });
  const invitation = await gm.locator('#network-invite').inputValue();
  const invitationURL = new URL(invitation); invitationURL.hostname = '127.0.0.1';
  const playerContext = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  await playerContext.addInitScript(() => { const Native = window.WebSocket; window.__roomSockets = []; window.WebSocket = class extends Native { constructor(...args) { super(...args); window.__roomSockets.push(this); } }; });
  const player = await playerContext.newPage(); player.on('pageerror', e => errors.push('Player: ' + e.message));
  const requests = []; player.on('request', request => requests.push(request.url()));
  await player.goto(invitationURL.href); await player.locator('#room-player-name').fill('Игрок'); await player.locator('#room-join-submit').click();
  await player.getByText('Общая сцена', { exact: true }).first().waitFor();
  const getPosition = (page, id) => page.evaluate(id => {
    const s = window.BABYLON.EngineStore.Instances.flatMap(e => e.scenes).find(s => s.getMeshByName('floor'));
    const root = s?.getTransformNodeByName(`figure:${id}`); return root ? { x: root.position.x, z: root.position.z } : null;
  }, id);
  await player.waitForFunction(id => window.BABYLON.EngineStore.Instances.some(e => e.scenes.some(s => s.getTransformNodeByName(`figure:${id}`))), visible.id);
  assert.equal(await getPosition(player, hidden.id), null);
  assert.ok(requests.some(url => url.includes('/assets/map-image'))); assert.ok(requests.some(url => url.includes('/assets/base-texture')));
  const credentials = await player.evaluate(() => JSON.parse(sessionStorage.getItem('hollowtable-room-session-v1')));
  const snapshot = await (await fetch(`${credentials.base}/api/rooms/${credentials.id}/session`, { headers: { Authorization: `Bearer ${credentials.token}` } })).json();
  assert.equal(snapshot.session.role, 'player'); assert.equal(snapshot.project.scenes.length, 1);
  assert.equal(JSON.stringify(snapshot).includes('СЕКРЕТНЫЙ'), false); assert.equal(JSON.stringify(snapshot).includes('НЕ ОТПРАВЛЯТЬ'), false);
  assert.equal((await fetch(`${credentials.base}/api/rooms/${credentials.id}/assets/model-secret`, { headers: { Authorization: `Bearer ${credentials.token}` } })).status, 403);
  assert.equal((await fetch(`${credentials.base}/api/library/project`)).status, 404);
  assert.equal((await fetch(`${credentials.base}/server/rooms.mjs`)).status, 404);

  // Same documented SDK and same controls on both sides.
  await gm.locator('#close-network').click(); await gm.locator('#extensions-toggle').click(); await gm.locator('#open-extensions').click(); await gm.locator('#extension-example').click();
  await gm.getByRole('button', { name: 'Подключить с выбранными разрешениями' }).click(); await gm.locator('#close-extensions').click();
  await player.locator('#extensions-toggle').waitFor(); await player.locator('#extensions-toggle').click(); await player.locator('#extension-launchers button').first().click();
  const frame = await (await player.locator('.extension-pane iframe').first().elementHandle()).contentFrame();
  await frame.locator('#figures article').first().waitFor();
  await frame.evaluate(async id => { await HT.selection.set(id); await HT.scene.updateFigures([{ id, position: { x: 5.2, y: 0, z: 4.2 }, rotation: 75 }]); await HT.storage.set('figure', { hp: 7, initiative: 13 }, id); }, visible.id);
  await gm.waitForFunction(id => window.BABYLON.EngineStore.Instances.some(e => e.scenes.some(s => s.getTransformNodeByName(`figure:${id}`)?.position.x === 5.5)), visible.id);
  assert.equal((await getPosition(player, visible.id)).x, 5.5);
  // Network connection interruption, without leaving the room: automatic reconnect.
  const connections = await player.evaluate(() => { const n = window.__roomSockets.length; window.__roomSockets.at(-1).close(); return n; });
  await player.waitForFunction(n => window.__roomSockets.length > n && window.__roomSockets.at(-1).readyState === 1, connections);
  await player.reload(); await player.getByText('Общая сцена', { exact: true }).first().waitFor();
  await player.waitForFunction(id => window.BABYLON.EngineStore.Instances.some(e => e.scenes.some(s => s.getTransformNodeByName(`figure:${id}`)?.position.x === 5.5)), visible.id);
  assert.equal(await player.evaluate(() => localStorage.getItem('three-d-owlbear-scenes-v1')), null);
  const disk = await (await fetch(localURL + '/api/library/project')).json();
  assert.equal(disk.scenes[0].figures[0].position.x, 5.5);
  assert.equal(disk.scenes[0].figures[0].extensionData['org.hollowtable.initiative'].hp, 7);

  const handle = await player.evaluate(id => {
    const B = window.BABYLON, scene = B.EngineStore.Instances.flatMap(e => e.scenes).find(s => s.getMeshByName('floor')); scene.render();
    const mesh = scene.meshes.find(m => m.metadata?.figureId === id && m.isPickable && m.getTotalVertices() > 0);
    const engine = scene.getEngine(), rect = engine.getRenderingCanvas().getBoundingClientRect();
    const point = B.Vector3.Project(mesh.getBoundingInfo().boundingSphere.centerWorld, B.Matrix.Identity(), scene.getTransformMatrix(), scene.activeCamera.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight()));
    return { x: rect.left + point.x * rect.width / engine.getRenderWidth(), y: rect.top + point.y * rect.height / engine.getRenderHeight() };
  }, visible.id);
  const beforeDrag = await getPosition(player, visible.id);
  await player.mouse.move(handle.x, handle.y); await player.mouse.down();
  // Keep holding through several server round trips; a short drag missed dropped capture.
  let earlier;
  for (let step = 1; step <= 12; step++) {
    await player.mouse.move(handle.x + step * 10, handle.y + step * 2);
    await player.waitForTimeout(120);
    if (step === 4) earlier = await getPosition(player, visible.id);
  }
  const held = await getPosition(player, visible.id);
  assert.ok(Math.hypot(held.x - earlier.x, held.z - earlier.z) > .1, 'Drag continues after repeated server replies');
  await player.mouse.up();
  const highlights = await player.evaluate(id => {
    const scene = window.BABYLON.EngineStore.Instances.flatMap(e => e.scenes).find(s => s.getMeshByName('floor'));
    return { rings: scene.meshes.filter(m => m.name === `ring-${id}` && m.isVisible).length,
      extra: scene.meshes.filter(m => m.name.startsWith('extension:org.hollowtable.initiative:')).length };
  }, visible.id);
  assert.deepEqual(highlights, { rings: 1, extra: 0 }, 'Initiative extension must not duplicate the tabletop selection highlight');
  const dragged = await getPosition(player, visible.id);
  assert.ok(Math.hypot(dragged.x - beforeDrag.x, dragged.z - beforeDrag.z) > .1, 'Native player drag moves the model');
  await gm.waitForFunction(({ id, position }) => window.BABYLON.EngineStore.Instances.some(e => e.scenes.some(s => {
    const root = s.getTransformNodeByName(`figure:${id}`); return root && Math.abs(root.position.x - position.x) < .001 && Math.abs(root.position.z - position.z) < .001;
  })), { id: visible.id, position: dragged });

  // GM changes active scene; the player follows and loses access to former scene assets.
  await gm.locator('#active-scene-button').click(); await gm.locator('.scene-choice').filter({ hasText: 'Следующая сцена' }).click();
  await player.getByText('Следующая сцена', { exact: true }).first().waitFor();
  await player.waitForFunction(id => !window.BABYLON.EngineStore.Instances.some(e => e.scenes.some(s => s.getTransformNodeByName(`figure:${id}`))), visible.id);
  assert.equal((await fetch(`${credentials.base}/api/rooms/${credentials.id}/assets/model-visible`, { headers: { Authorization: `Bearer ${credentials.token}` } })).status, 403);
  assert.deepEqual(requests.filter(url => !url.startsWith(credentials.base) && !url.startsWith('blob:') && !url.startsWith('data:')), []);
  await mkdir(new URL('artifacts/', root), { recursive: true });
  await player.screenshot({ path: fileURLToPath(new URL('artifacts/multiplayer-player.png', root)) });
  await gm.locator('#open-network').click(); gm.once('dialog', dialog => dialog.accept()); await gm.locator('#network-close-room').click();
  await gm.locator('#network-create-form').waitFor({ state: 'visible' });
  assert.equal((await fetch(`${credentials.base}/api/rooms/${credentials.id}/session`, { headers: { Authorization: `Bearer ${credentials.token}` } })).status, 404);
  assert.equal((await fetch(localURL + '/api/library/assets/model-visible')).status, 200);
  assert.deepEqual(errors, []);
  console.log('Multiplayer browser checks passed: independent GM/player, streamed GLB, shared moves, plugin HP, hidden data/files filtered, scene switch, reconnect and no player project storage.');
} catch (e) { console.error(output); throw e; }
finally {
  await browser?.close();
  if (server.exitCode === null) { const stop = once(server, 'exit'); server.kill(); await stop; }
  if (!resolve(temporary).startsWith(resolve(tmpdir()) + sep)) throw new Error('Unexpected test directory');
  await rm(temporary, { recursive: true, force: true });
}
