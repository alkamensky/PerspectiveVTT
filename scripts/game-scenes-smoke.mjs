import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { openDefaultLibrary } from '../server/library.mjs';
import { createLocalServer } from '../server/local.mjs';
import { makeScene, makeFigure } from '../src/core/project.js';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
const out = join(root, 'artifacts', 'game-scenes');
await mkdir(out, { recursive: true });
const temp = await mkdtemp(join(out, 'fixture-'));
const assets = join(temp, 'assets');
const library = await openDefaultLibrary(assets);
const robot = await readFile(join(root, 'examples', 'demo-animated-robot.glb'));
await library.folder.putAsset({ id: 'robot', name: 'Robot.glb', kind: 'figure', blob: new Blob([robot]) });
const table = makeScene('Испытательный полигон', { cols: 14, rows: 10, snap: false });
const scout = makeFigure('stock', 'Пилот', { x: -3, z: -2 });
const model = makeFigure('glb', 'Робот', { x: 0, z: 0 }, 'robot');
table.figures.push(model, makeFigure('glb', 'Второй робот', { x: 3, z: 2 }, 'robot'), scout);
await library.folder.saveProject({ version: 1, activeId: table.id, scenes: [table] });
const service = await createLocalServer({ root, env: { PORT: '0', ROOM_PORT: '0', ROOM_HOST: '127.0.0.1',
  HOLLOWTABLE_ASSETS: assets, HOLLOWTABLE_ROOMS: join(temp, 'rooms'), HOLLOWTABLE_EXTERNAL_CHECK: '0' } });
const gate = Promise.withResolvers(), commit = Promise.withResolvers(), errors = [];
const archive = process.argv.includes('--archive');
async function checkCameraShot(name) {
  const mode = await player.locator('#camera-mode-name').textContent();
  await player.keyboard.press('Control+Shift+s');
  const frame = player.locator('.archive-window[open][data-mode=select] canvas');
  await frame.waitFor({ timeout: 5000 });
  assert.ok(await frame.evaluate(canvas => {
    const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    return new Set(new Uint32Array(data.buffer)).size > 100;
  }));
  await shot(player, name);
  await player.keyboard.press('Escape');
  await frame.waitFor({ state: 'hidden' });
  assert.equal(await player.locator('#camera-mode-name').textContent(), mode);
}
let browser, gm, player, downloads = 0;
async function shot(page, name) {
  await page.evaluate(async () => {
    await window.testScene()?.whenReadyAsync();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  const expected = { '03-loaded': 3, '07-choose': 2, '08-walk': 1 };
  if (name in expected) assert.equal(await page.evaluate(() => {
    const scene = window.testScene();
    return scene.transformNodes.filter(node => node.name.startsWith('figure:') && node.isEnabled() &&
      node.getChildMeshes().some(mesh => mesh.isVisible && scene.getActiveMeshes().contains(mesh))).length;
  }), expected[name], name);
  const mask = name === '04-library' ? [page.locator('#library-storage-name')] : [];
  await page.screenshot({ path: join(out, name + '.jpg'), quality: 87, mask, maskColor: '#222332' });
}
const ready = (page, mode) => page.waitForFunction(mode => document.querySelector('#app').dataset.perspective === mode &&
  document.querySelector('#fatal-error').hidden, mode);
async function position(page, id) {
  return page.evaluate(id => window.testScene().getTransformNodeByName('figure:' + id)?.position.asArray(), id);
}
async function point(page, id, x, z) {
  return page.evaluate(({ id, x, z }) => {
    const B = window.BABYLON, scene = window.testScene(), e = scene.getEngine();
    const world = id ? scene.getMeshByName('body-' + id).getAbsolutePosition() : new B.Vector3(x, 0, z);
    const p = B.Vector3.Project(world, B.Matrix.Identity(), scene.getTransformMatrix(), scene.activeCamera.viewport.toGlobal(e.getRenderWidth(), e.getRenderHeight()));
    return [p.x, p.y];
  }, { id, x, z });
}
try {
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge', headless: true });
  gm = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  player = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  for (const page of [gm, player]) {
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      sessionStorage.setItem('hollowtable-0.5-welcome', '1');
      window.testScene = () => window.BABYLON?.EngineStore.Instances.find(e => e.getRenderingCanvas()?.id === 'render-canvas')?.scenes[0];
    });
  }
  // Hold the reliable batch to prove the observer receives intermediate
  // coordinates independently of both a save and the pending model download.
  let holding = true, held = 0;
  await gm.routeWebSocket('**/socket', ws => {
    const server = ws.connectToServer();
    ws.onMessage(async data => {
      if (holding) {
        const { type } = JSON.parse(data);
        if (type === 'operations') { held++; await commit.promise; }
        if (type === 'motion') await new Promise(resolve => setTimeout(resolve, 100));
      }
      server.send(data);
    });
  });
  await gm.goto(service.url);
  await gm.waitForFunction(name => document.querySelector('#active-title').textContent === name || !document.querySelector('#fatal-error').hidden, table.name);
  assert.equal(await gm.locator('#fatal-error').textContent(), '');
  if (archive) {
    await gm.locator('#extensions-toggle').click();
    await gm.locator('#open-extensions').click();
    await gm.getByRole('switch', { name: 'Архив' }).click();
    await gm.locator('#close-extensions').click();
    await gm.locator('.archive-folder').waitFor();
  }
  await gm.locator('#open-network').click(); await gm.locator('#network-create').click();
  await gm.locator('#network-connected').waitFor();
  const credentials = await gm.evaluate(() => JSON.parse(sessionStorage.getItem('hollowtable-room-session-v1')));
  await gm.locator('#close-network').click();
  await player.route('**/assets/robot', async route => { downloads++; await gate.promise; await route.continue(); });
  let previews = 0;
  player.on('websocket', ws => ws.on('framereceived', ({ payload }) => { if (JSON.parse(payload).type === 'motion') previews++; }));
  await player.goto(credentials.base + '/?room=' + credentials.id + '#invite=' + credentials.inviteToken);
  await player.locator('#room-player-name').fill('Пилот'); await player.locator('#room-join-submit').click();
  await player.waitForFunction(() => window.testScene()?.getMeshByName('loading-model') && document.querySelector('#network-indicator').textContent === 'В комнате');
  await shot(player, '01-loading');
  await gm.mouse.move(...await point(gm, scout.id)); await gm.mouse.down();
  // Both browser contexts use the same machine clock. Measure a rendered
  // displacement on the observer, not just receipt of a WebSocket frame.
  await player.evaluate(id => {
    const scene = window.testScene(), root = scene.getTransformNodeByName('figure:' + id);
    const initialX = root.position.x;
    const observer = scene.onAfterRenderObservable.add(() => {
      if (root.position.x - initialX <= .05) return;
      window.firstMovedFrame = Date.now();
      scene.onAfterRenderObservable.remove(observer);
    });
  }, scout.id);
  await gm.evaluate(() => window.addEventListener('pointermove', () => { window.dragStart = Date.now(); }, { once: true, capture: true }));
  await gm.mouse.move(...await point(gm, null, 2, -2), { steps: 12 });
  await gm.waitForTimeout(360);
  assert.ok(held > 0);
  await player.waitForFunction(() => window.firstMovedFrame);
  const firstFrameMs = await player.evaluate(() => window.firstMovedFrame) - await gm.evaluate(() => window.dragStart);
  assert.ok(Number.isFinite(firstFrameMs) && firstFrameMs >= 0);
  assert.ok(previews > 0);
  await shot(player, '02-drag');
  holding = false; commit.resolve();
  await gm.mouse.move(...await point(gm, null, 4, -2), { steps: 6 }); await gm.mouse.up();
  await player.waitForFunction(id => window.testScene().getTransformNodeByName('figure:' + id).position.x > 3.9, scout.id);
  gate.resolve();
  await player.waitForFunction(() => !window.testScene().getMeshByName('loading-model') && window.testScene().animationGroups.length >= 4);
  assert.equal(downloads, 1);
  await shot(player, '03-loaded');
  await gm.locator('#dock-library').click(); await gm.locator('[data-library-category=scenes]').click();
  await shot(gm, '04-library');
  await gm.locator('#library-add').click();
  const form = gm.locator('#new-scene-form');
  await form.locator('[name=name]').fill('Патруль');
  assert.equal(await form.locator('option[value=game]').count(), 1);
  await form.locator('[name=perspective]').selectOption('game');
  await form.locator('[name=cinematic]').check();
  await shot(gm, '05-settings');
  await form.locator('[type=submit]').click();
  await gm.locator('.library-asset-card').filter({ hasText: 'Патруль' }).locator('.library-use').click();
  await ready(player, 'game');
  await player.locator('#camera-mode-name').filter({ hasText: 'ОБЛЁТ' }).waitFor();
  await gm.locator('#camera-exit').click();
  await gm.locator('#camera-reset').click();
  await gm.locator('[data-category=characters]').click();
  const shelf = gm.locator('#shelf-content .asset-tile');
  await shelf.filter({ hasText: 'Фигурка' }).click();
  await shelf.filter({ hasText: 'Мех' }).click();
  await player.waitForFunction(() => document.querySelectorAll('#game-avatar option').length === 2);
  await gm.locator('[data-category=characters]').click();
  const avatars = await player.locator('#game-avatar option').evaluateAll(options => options.map(o => o.value));
  for (const [id, z] of [[avatars[1], 3], [avatars[0], -2]]) {
    await gm.mouse.click(180, 200);
    await gm.mouse.move(...await point(gm, id)); await gm.mouse.down();
    await gm.mouse.move(...await point(gm, null, 0, z), { steps: 8 }); await gm.mouse.up();
    await player.waitForFunction(({ id, z }) => Math.abs(window.testScene().getTransformNodeByName('figure:' + id).position.z - z) < .05, { id, z });
  }
  await shot(player, '06-flight');
  if (archive) await checkCameraShot('06-archive-flight');
  await player.keyboard.press('Escape');
  await player.locator('#camera-reset').click();
  await shot(player, '07-choose');
  const avatar = await player.locator('#game-avatar').inputValue();
  const start = await position(gm, avatar);
  await player.locator('#game-enter').click();
  await player.waitForFunction(id => !window.testScene().getTransformNodeByName('figure:' + id).isEnabled(), avatar);
  await player.keyboard.down('w');
  await gm.waitForFunction(({ avatar, z }) => window.testScene().getTransformNodeByName('figure:' + avatar).position.z > z + .35, { avatar, z: start[2] });
  await player.keyboard.up('w');
  await shot(player, '08-walk');
  if (archive) await checkCameraShot('08-archive-walk');
  const end = await position(player, avatar);
  await gm.waitForFunction(({ avatar, z }) => Math.abs(window.testScene().getTransformNodeByName('figure:' + avatar).position.z - z) < .001, { avatar, z: end[2] });
  await player.keyboard.press('Escape');
  await player.locator('#game-enter').waitFor();
  await shot(player, '09-exit');
  await player.reload();
  await ready(player, 'game');
  await player.waitForFunction(id => window.testScene()?.getTransformNodeByName('figure:' + id), avatar);
  assert.deepEqual(await position(player, avatar), end);
  assert.deepEqual(errors, []);
  console.log({ held, previews, downloads, addedDelayMs: 100, firstFrameMs, movement: end[2] - start[2], screenshots: out });
} catch (error) {
  for (const [name, page] of [['gm', gm], ['player', player]]) {
    if (!page || page.isClosed()) continue;
    console.error(name, errors, await page.locator('#active-title, #toast, #fatal-error').allTextContents());
    if (!await page.locator('#network-backdrop:visible, #room-join-backdrop:visible').count()) await shot(page, 'failure-' + name);
  }
  throw error;
} finally {
  commit.resolve(); gate.resolve();
  await browser?.close();
  await service.close();
}
