import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { createLocalServer } from '../server/local.mjs';
import { makeScene, makeFigure } from '../src/core/project.js';

const root = new URL('../', import.meta.url);
await mkdir(new URL('artifacts/', root), { recursive: true });
const temporary = await mkdtemp(new URL('artifacts/multiplayer-startup-', root));
const assets = join(temporary, 'assets'); await mkdir(assets);
const first = makeScene('Slow network scene', { perspective: '3d', snap: false });
const ready = makeFigure('stock', 'Ready figure', { x: 0, z: 0 });
const slow = makeFigure('glb', 'Delayed model', { x: 4, z: 0 }, 'slow-model');
first.figures = [ready, slow];
const second = makeScene('Next flat scene', { perspective: '2d', snap: false });
second.figures = [makeFigure('stock', 'Next figure', { x: 0, z: 0 })];
await writeFile(join(assets, 'project.json'), JSON.stringify({ version: 1, activeId: first.id, scenes: [first, second] }));
const service = await createLocalServer({ env: { ...process.env, PORT: '0', ROOM_PORT: '0', ROOM_HOST: '127.0.0.1', HOLLOWTABLE_ASSETS: assets,
  HOLLOWTABLE_ROOMS: join(temporary, 'rooms'), HOLLOWTABLE_EXTERNAL_CHECK: '0' } });
const errors = []; let browser, releaseModel;
const held = new Promise(resolve => { releaseModel = resolve; });
let delayedRequests = 0;
// These functions run in a browser and intentionally use only observable Babylon state.
const cameraPose = () => {
  const s = window.BABYLON.EngineStore.Instances.flatMap(e => e.scenes).find(s => s.getMeshByName('floor'));
  const c = s.activeCamera;
  return { position: c.position.asArray(), rotation: c.rotation.asArray(), top: c.orthoTop, mode: c.mode };
};
const position = id => {
  const s = window.BABYLON.EngineStore.Instances.flatMap(e => e.scenes).find(s => s.getMeshByName('floor'));
  const node = s.getTransformNodeByName(`figure:${id}`);
  return node ? { x: node.position.x, z: node.position.z } : null;
};
async function drag(page, id, dx) {
  const point = await page.evaluate(id => {
    const B = window.BABYLON, s = B.EngineStore.Instances.flatMap(e => e.scenes).find(s => s.getMeshByName('floor'));
    s.render();
    const mesh = s.meshes.find(m => m.metadata?.figureId === id && m.isPickable && m.getTotalVertices() > 0);
    if (!mesh) throw new Error('No ready mesh to drag');
    const engine = s.getEngine(), rect = engine.getRenderingCanvas().getBoundingClientRect();
    const p = B.Vector3.Project(mesh.getBoundingInfo().boundingSphere.centerWorld, B.Matrix.Identity(), s.getTransformMatrix(), s.activeCamera.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight()));
    return { x: rect.left + p.x * rect.width / engine.getRenderWidth(), y: rect.top + p.y * rect.height / engine.getRenderHeight() };
  }, id);
  await page.mouse.move(point.x, point.y); await page.mouse.down();
  await page.mouse.move(point.x + dx, point.y + 16, { steps: 12 }); await page.mouse.up();
}
async function waitPosition(page, id, expected) {
  await page.waitForFunction(({ id, expected }) => {
    const s = window.BABYLON?.EngineStore.Instances.flatMap(e => e.scenes).find(s => s.getMeshByName('floor'));
    const n = s?.getTransformNodeByName(`figure:${id}`);
    return n && Math.abs(n.position.x - expected.x) < .001 && Math.abs(n.position.z - expected.z) < .001;
  }, { id, expected });
}
try {
  const model = await readFile(new URL('examples/demo-animated-robot.glb', root));
  const uploaded = await fetch(service.url + '/api/library/assets?preserveId=1', { method: 'POST', headers: {
    'X-Hollowtable-Asset': encodeURIComponent(JSON.stringify({ id: 'slow-model', name: 'model.glb', kind: 'figure' })),
  }, body: model }); assert.equal(uploaded.ok, true);
  const yandex = 'C:/Program Files/Yandex/YandexBrowser/Application/browser.exe';
  const executablePath = process.env.PLAYWRIGHT_EXECUTABLE || (await stat(yandex).then(() => yandex).catch(() => undefined));
  browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : { channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge' }),
    args: ['--host-resolver-rules=MAP player.perspective.test 127.0.0.1', '--no-proxy-server'] });
  const gm = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  gm.on('pageerror', e => errors.push('GM: ' + e.message));
  await gm.goto(service.url);
  await gm.waitForFunction(id => window.BABYLON?.EngineStore.Instances.some(e => e.scenes.some(s => s.getMeshByName(`ring-${id}`))), slow.id);
  await gm.evaluate(() => {
    const B = window.BABYLON, s = B.EngineStore.Instances.flatMap(e => e.scenes).find(s => s.getMeshByName('floor'));
    s.activeCamera.position.set(0, 18, 20); s.activeCamera.setTarget(B.Vector3.Zero());
  });
  await gm.locator('#open-network').click(); await gm.locator('#network-create:enabled').waitFor();
  await gm.locator('#network-create').click();
  await gm.waitForFunction(() => sessionStorage.getItem('hollowtable-room-session-v1'));
  await gm.getByText('Материалы текущей сцены переданы.', { exact: true }).waitFor();
  const credentials = await gm.evaluate(() => JSON.parse(sessionStorage.getItem('hollowtable-room-session-v1')));
  const url = new URL(credentials.base); url.hostname = 'player.perspective.test';
  url.searchParams.set('room', credentials.id); url.hash = new URLSearchParams({ invite: credentials.inviteToken }).toString();
  await gm.locator('#close-network').click();
  const player = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  player.on('pageerror', e => errors.push('Player: ' + e.message));
  await player.addInitScript(() => { const Native = window.WebSocket; window.__roomSockets = []; window.WebSocket = class extends Native { constructor(...args) { super(...args); window.__roomSockets.push(this); } }; });
  await player.route('**/assets/slow-model', async route => { delayedRequests++; await held; await route.continue().catch(() => {}); });
  await player.goto(url.href); await player.locator('#room-player-name').fill('LAN player'); await player.locator('#room-join-submit').click();
  await player.waitForFunction(() => document.getElementById('save-status').textContent.includes('Сетевая партия'));
  await player.waitForFunction(id => window.BABYLON?.EngineStore.Instances.some(e => e.scenes.some(s => s.getMeshByName(`ring-${id}`))), ready.id);
  for (let i = 0; delayedRequests === 0 && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(delayedRequests, 1);
  assert.equal(await player.evaluate(() => window.isSecureContext), false, 'Test must use the ordinary insecure LAN HTTP path');
  const initialPose = await gm.evaluate(cameraPose);
  await player.waitForFunction(expected => {
    const s = window.BABYLON.EngineStore.Instances.flatMap(e => e.scenes).find(s => s.getMeshByName('floor'));
    return s.activeCamera.position.asArray().every((v, i) => Math.abs(v - expected.position[i]) < .001)
      && s.activeCamera.rotation.asArray().every((v, i) => Math.abs(v - expected.rotation[i]) < .001);
  }, initialPose);
  const before = await player.evaluate(position, ready.id);
  await drag(player, ready.id, 90);
  const moved = await player.evaluate(position, ready.id);
  assert.ok(Math.hypot(moved.x - before.x, moved.z - before.z) > .1);
  await waitPosition(gm, ready.id, moved);
  const count = await player.evaluate(() => { const count = window.__roomSockets.length; window.__roomSockets.at(-1).close(); return count; });
  await player.waitForFunction(count => window.__roomSockets.length > count && document.getElementById('network-indicator').textContent === 'В комнате', count);
  await drag(gm, ready.id, -75); const gmMoved = await gm.evaluate(position, ready.id); await waitPosition(player, ready.id, gmMoved);
  // A second participant requests a fresh GM viewpoint; existing players keep their own view.
  await player.evaluate(() => { const s = window.BABYLON.EngineStore.Instances.flatMap(e => e.scenes).find(s => s.getMeshByName('floor')); s.activeCamera.rotation.y += .7; });
  const independentPose = await player.evaluate(cameraPose);
  const late = await browser.newPage(); late.on('pageerror', e => errors.push('Late player: ' + e.message));
  await late.goto(url.href); await late.locator('#room-player-name').fill('Late player'); await late.locator('#room-join-submit').click();
  await late.waitForFunction(() => document.getElementById('save-status').textContent.includes('Сетевая партия'));
  await late.waitForFunction(expected => {
    const s = window.BABYLON?.EngineStore.Instances.flatMap(e => e.scenes).find(s => s.getMeshByName('floor'));
    return s && Math.abs(s.activeCamera.rotation.y - expected.rotation[1]) < .001;
  }, await gm.evaluate(cameraPose));
  assert.deepEqual(await player.evaluate(cameraPose), independentPose);
  await gm.locator('#active-scene-button').click(); await gm.locator('.scene-choice').filter({ hasText: second.name }).click();
  await player.waitForFunction(() => document.getElementById('active-title').textContent === 'Next flat scene');
  await player.waitForFunction(() => {
    const B = window.BABYLON, s = B.EngineStore.Instances.flatMap(e => e.scenes).find(s => s.getMeshByName('floor'));
    return s.activeCamera.mode === B.Camera.ORTHOGRAPHIC_CAMERA;
  });
  releaseModel(); await new Promise(resolve => setTimeout(resolve, 250));
  assert.equal(await player.locator('#toast').evaluate(el => el.classList.contains('show') && /aborted|не загрузилась|Ошибка синхронизации/i.test(el.textContent)), false);
  assert.deepEqual(await player.evaluate(cameraPose), await gm.evaluate(cameraPose));
  assert.equal(await player.evaluate(() => localStorage.getItem('three-d-owlbear-scenes-v1')), null);
  await player.screenshot({ path: join(temporary, 'player-after-scene-switch.png') });
  assert.deepEqual(errors, []);
  console.log('Multiplayer startup check passed: Yandex/Chromium, insecure LAN HTTP, delayed GLB, early room status, bidirectional native drags, reconnect, initial camera, independent cameras, scene switch and cancellation.');
  console.log('Isolated test artifacts: ' + temporary);
} catch (error) {
  console.error('Browser errors:', errors);
  for (const context of browser?.contexts() || []) for (const page of context.pages()) {
    console.error(await page.evaluate(() => Object.fromEntries(['active-title', 'network-status', 'save-status', 'fatal-error', 'toast'].map(id => [id, document.getElementById(id)?.textContent]))).catch(() => 'Page unavailable'));
  }
  throw error;
} finally {
  releaseModel(); await browser?.close(); await service.close();
}
