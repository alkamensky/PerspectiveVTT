import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { openDefaultLibrary } from '../server/library.mjs';
import { createLocalServer } from '../server/local.mjs';
import { makeScene, makeFigure } from '../src/core/project.js';
import { invitationURL } from '../src/network/invitations.js';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
const out = join(root, 'artifacts', 'figure-menu');
await mkdir(out, { recursive: true });
const dir = await mkdtemp(join(out, 'fixture-'));
const library = await openDefaultLibrary(join(dir, 'assets'));
const robot = await readFile(join(root, 'examples', 'demo-animated-robot.glb'));
await library.folder.putAsset({ id: 'robot', name: 'Robot.glb', kind: 'figure', blob: new Blob([robot]) });
const board = makeScene('Испытательный полигон', { cols: 12, rows: 8, snap: false });
const game = makeScene('Разведка', { ...board.config, perspective: 'game' });
for (const scene of [board, game]) {
  const pilot = makeFigure('glb', 'Пилот', { x: 0, z: 0 }, 'robot');
  pilot.scale = 1.8;
  const guard = makeFigure('glb', 'Дозорный', scene === game ? { x: .6, z: 3.2 } : { x: -3.2, z: 2.2 }, 'robot');
  if (scene === game) guard.scale = 1.65;
  scene.figures.push(pilot, guard);
}
await library.folder.saveProject({ version: 1, activeId: board.id, scenes: [board, game] });
const service = await createLocalServer({ root, env: { PORT: '0', ROOM_PORT: '0', ROOM_HOST: '127.0.0.1',
  HOLLOWTABLE_ASSETS: library.path, HOLLOWTABLE_ROOMS: join(dir, 'rooms'), HOLLOWTABLE_EXTERNAL_CHECK: '0' } });
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge' });
const errors = [];
async function createPage() {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(12000);
  await page.addInitScript(() => {
    sessionStorage.setItem('hollowtable-0.5-welcome','1');
    window.testScene = () => window.BABYLON?.EngineStore.Instances.find(e => e.getRenderingCanvas()?.id === 'render-canvas')?.scenes[0];
  });
  return page;
}
const shot = (page, name) => page.screenshot({ path: join(out, name + '.jpg'), quality: 90 });
async function select(page, scene, index = 0, loading = false) {
  const id = scene.figures[index].id;
  await page.waitForFunction(({id, loading}) => window.testScene()?.meshes.some(m => m.metadata?.figureId === id && m.getTotalVertices() && (m.name === 'loading-model') === loading), {id, loading});
  const point = await page.evaluate(async id => {
    const s = window.testScene(), B = window.BABYLON, e = s.getEngine();
    await s.whenReadyAsync();
    const mesh = s.meshes.filter(m => m.metadata?.figureId === id && m.getTotalVertices()).sort((a,b) => b.getTotalVertices() - a.getTotalVertices())[0];
    mesh.computeWorldMatrix(true);
    const p = B.Vector3.Project(mesh.getBoundingInfo().boundingBox.centerWorld, B.Matrix.Identity(), s.getTransformMatrix(), s.activeCamera.viewport.toGlobal(e.getRenderWidth(), e.getRenderHeight()));
    return [p.x, p.y];
  }, id);
  await page.mouse.click(...point);
  await page.locator('#handle-turn').waitFor();
}
try {
  const gm = await createPage();
  await gm.goto(service.url);
  await select(gm, board);
  assert.equal(await gm.locator('#open-properties,#selected-pill').count(), 0);
  await gm.mouse.move(260, 100);
  await shot(gm, '01-controls');
  const clips = gm.locator('#figure-clips button');
  await gm.locator('#handle-animation').click();
  assert.deepEqual(await clips.allTextContents(), ['Вращение','Покачивание']);
  await shot(gm, '02-choose');
  await gm.keyboard.press('Escape');
  assert.equal(await gm.locator('#figure-clips').isVisible(), false);
  assert.ok(await gm.locator('#handle-turn').isVisible());
  await gm.locator('#handle-animation').click();
  await clips.first().click();
  await gm.waitForFunction(id => window.testScene().animationGroups.some(g => g.name === id + ':Вращение' && g.isPlaying && g.getCurrentFrame() > 25), board.figures[0].id);
  assert.equal(await gm.evaluate(() => window.testScene().animationGroups.filter(g => g.isPlaying).length), 1);
  await gm.mouse.move(250, 140);
  await shot(gm, '03-play');
  await gm.locator('#selected-edit').click();
  await shot(gm, '04-options');
  await gm.locator('#figure-precision summary').click();
  assert.ok(await gm.locator('#object-elevation').isVisible());
  await gm.locator('#close-properties').click();
  await gm.locator('#handle-follow').click();
  await gm.locator('#camera-mode-name').filter({ hasText: 'ЗА СПИНОЙ' }).waitFor();
  await gm.mouse.move(220, 100);
  await shot(gm, '05-follow');
  await gm.keyboard.press('Escape');
  await gm.locator('#camera-reset').click();
  await gm.locator('#open-network').click();
  await gm.locator('#network-create').click();
  await gm.locator('#network-connected').waitFor();
  const credentials = await gm.evaluate(() => JSON.parse(sessionStorage.getItem('hollowtable-room-session-v1')));
  await gm.locator('#close-network').click();
  const player = await createPage();
  const gate = Promise.withResolvers();
  await player.route('**/assets/robot', async route => { await gate.promise; await route.continue(); });
  await player.goto(invitationURL(credentials.base, credentials.id, credentials.inviteToken));
  await player.locator('#room-player-name').fill('Наблюдатель');
  await player.locator('#room-join-submit').click();
  await select(player, board, 0, true);
  await player.locator('#handle-follow').waitFor();
  assert.equal(await player.locator('#handle-animation').isVisible(), false);
  await player.mouse.move(260, 100);
  await shot(player, 'player-loading');
  gate.resolve();
  await player.locator('#handle-animation').waitFor();
  await player.locator('#handle-animation').click();
  await shot(player, 'player-ready');
  await player.locator('#figure-clips button').last().click();
  await player.waitForFunction(() => window.testScene().animationGroups.some(g => g.name.endsWith(':Покачивание') && g.isPlaying));
  assert.equal(await player.locator('#handle-lock,#handle-visible').evaluateAll(nodes => nodes.some(el => el.offsetWidth)), false);
  await gm.locator('#active-scene-button').click();
  await gm.locator('.scene-choice').filter({ hasText: game.name }).click();
  await select(player, game);
  await player.mouse.move(260,100);
  assert.equal(await player.locator('#handle-follow').getAttribute('title'), 'От первого лица');
  await shot(player, '06-avatar');
  await player.locator('#handle-follow').click();
  await player.locator('#camera-mode-name').filter({ hasText: 'ОТ ПЕРВОГО ЛИЦА' }).waitFor();
  await player.mouse.move(650, 400);
  await player.mouse.down({ button: 'right' });
  await player.mouse.move(650, 514, { steps: 6 });
  await player.mouse.up({ button: 'right' });
  await player.waitForFunction(() => window.testScene().activeCamera.rotation.x > .2);
  await shot(player, '07-eyes');
  await select(gm, game);
  await gm.waitForFunction(() => document.getElementById('handle-follow').disabled);
  assert.equal(await gm.locator('#handle-follow').getAttribute('title'), 'Аватар занят другим игроком');
  await gm.mouse.move(260, 100);
  await shot(gm, 'avatar-busy');
  await player.keyboard.press('Escape');
  await gm.waitForFunction(() => !document.getElementById('handle-follow').disabled);
  await player.locator('#camera-mode-hud').waitFor({ state: 'hidden' });
  await shot(player, '08-return');
  await gm.setViewportSize({ width: 390, height: 760 });
  await gm.locator('#toast.show').waitFor({ state: 'hidden' });
  await gm.locator('#handle-animation').click();
  await gm.waitForFunction(() => {
    const rect = document.getElementById('figure-clips').getBoundingClientRect();
    return rect.x > 0 && rect.right < innerWidth && rect.bottom < innerHeight;
  });
  await shot(gm, '09-narrow');
  assert.deepEqual(errors, []);
  console.log('Passed contextual clip playback, late load, role controls, follow, avatar occupancy, exit, narrow screen.');
} finally {
  await browser.close();
  await service.close();
}
