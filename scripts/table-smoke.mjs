import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { makeScene, makeFigure } from '../src/core/project.js';
import { cellCenter } from '../src/grids.js';
import { undoScenario } from './undo-scenario.mjs';

const baseline = process.argv.includes('--baseline');
const root = fileURLToPath(new URL(process.argv.includes('--game') ? '../game/resources/app/' : '../', import.meta.url));
const { createRoomServer } = await import(pathToFileURL(join(root, 'server/rooms.mjs')));
const undo = process.argv.includes('--undo');
const output = fileURLToPath(new URL(undo ? '../artifacts/undo/' : '../artifacts/table/', import.meta.url));
await mkdir(output, { recursive: true });
const directory = await mkdtemp(join(output, 'isolated-'));
const service = await createRoomServer({ root, directory, host: '127.0.0.1', port: 0 });
const base = 'http://127.0.0.1:' + service.port;
const errors = [];
let browser;
async function shot(page, name) {
  await page.waitForTimeout(280);
  await page.screenshot({ path: join(output, name + '.png') });
  console.log(name);
}
async function at(page, p) {
  return page.evaluate(p => {
    const B = window.BABYLON, e = B.EngineStore.Instances.find(e => e.getRenderingCanvas()?.id === 'render-canvas');
    const scene = e.scenes[0], camera = scene.activeCamera;
    const pos = B.Vector3.Project(new B.Vector3(p.x, p.y || 0, p.z), B.Matrix.Identity(), scene.getTransformMatrix(),
      camera.viewport.toGlobal(innerWidth, innerHeight));
    return [pos.x, pos.y];
  }, p);
}
async function hasInk(page, expected) {
  await page.waitForFunction(expected => {
    const c = document.querySelector('#table-ink');
    const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    return new Uint32Array(data.buffer).some(n => n !== 0) === expected;
  }, expected, { timeout: 5000 });
}
async function selected(page, expected) {
  await page.waitForFunction(expected => {
    const scene = BABYLON.EngineStore.Instances.find(e => e.getRenderingCanvas()?.id === 'render-canvas').scenes[0];
    const layer = scene.getHighlightLayerByName('table-selection');
    return scene.meshes.some(mesh => layer?.hasMesh(mesh)) === expected;
  }, expected, { timeout: 5000 });
}
async function run(perspective) {
  const flat = perspective === '2d';
  const config = { perspective, grid: flat ? 'hex' : 'square', cols: 14, rows: 10 };
  if (flat) Object.assign(config, { mapWidth: 14, mapHeight: 10, cellSize: 1, gridOffsetX: .25, gridOffsetZ: -.15 });
  const scene = makeScene(flat ? 'Переправа' : 'Северный пост', config);
  const pos = cellCenter(config, flat ? 7 : 5, flat ? 5 : 2);
  scene.figures.push(makeFigure('robot', 'Страж', pos), makeFigure('stock', 'Лучник', cellCenter(config, 10, 4)));
  const response = await fetch(base + '/api/rooms', { method: 'POST', headers: { Authorization: 'Bearer ' + service.adminKey },
    body: JSON.stringify({ project: { version: 1, activeId: scene.id, scenes: [scene] } }) });
  const owner = await response.json(); assert.equal(response.status, 201, owner.error);
  const [gm, player] = await Promise.all([true, false].map(async host => {
    const page = await browser.newPage({ viewport: { width: host ? 1200 : 1100, height: host ? 760 : 710 } });
    page.setDefaultTimeout(12000);
    page.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
    page.on('console', m => { if (m.type() === 'error' && /shader|compile/i.test(m.text())) errors.push(m.text()); });
    await page.addInitScript(saved => {
      sessionStorage.setItem('hollowtable-0.5-welcome','1');
      if (saved) sessionStorage.setItem('hollowtable-room-session-v1', JSON.stringify(saved));
    }, host ? { id: owner.id, token: owner.token, base } : null);
    await page.goto(base + '/?room=' + owner.id + (host ? '' : '#invite=' + owner.inviteToken));
    if (!host) { await page.fill('#room-player-name', 'Разведчик'); await page.click('#room-join-submit'); }
    await page.waitForFunction(name => document.querySelector('#active-title').textContent === name, scene.name);
    await page.waitForFunction(() => window.BABYLON.EngineStore.LastCreatedScene?.getFrameId() > 5);
    return page;
  }));
  const a = cellCenter(config, 3, 4), b = cellCenter(config, 8, 7);
  const start = await at(player, a), end = await at(player, b);
  const move = async (p, xy, steps = 1) => p.mouse.move(...xy, { steps });
  if (undo) {
    await undoScenario({ gm, player, at, shot, scene, flat, baseline, room: service.rooms.get(owner.id) });
    await player.close(); await gm.close();
    return;
  }
  if (baseline) {
    await shot(player, '00-before');
    await player.click('[data-tool=measure]'); await move(player, start); await player.mouse.down(); await move(player, end, 5);
    await shot(gm, '00-before-remote'); await player.mouse.up(); await shot(player, '00-before-release');
    return;
  }
  await gm.waitForFunction(() => document.getElementById('roster-count').textContent === '2');
  if (flat) {
    await shot(player, '01-connected');
    await player.click('#roster-toggle'); await player.fill('#profile-name', 'Ива');
    await player.click('#profile-colors [title="Мятный"]'); await shot(player, '02-edit');
    await player.click('#profile-form .primary'); await gm.click('#roster-toggle');
    await gm.waitForFunction(() => document.querySelector('#roster-list').textContent.includes('Ива'));
    assert.equal(await gm.locator('#profile-colors').isVisible(), false);
    await shot(gm, '03-saved'); await gm.click('#roster-toggle');
    await player.click('#roster-toggle');
  }
  await player.click('[data-tool=measure]');
  if (flat) await player.click('[data-ink=cells]');
  await move(player, start); await player.mouse.down(); await move(player, end, 6);
  await hasInk(gm, true); await shot(player, perspective + '-measure'); await shot(gm, perspective + '-remote');
  await player.mouse.up(); await hasInk(gm, false); await hasInk(player, false);
  await shot(gm, perspective + '-released');
  await move(player, start); await player.mouse.down(); await move(player, end, 3);
  await hasInk(gm, true);
  await player.keyboard.press('Escape');
  await hasInk(gm, false); await player.mouse.up();
  await player.click('[data-tool=marker]'); await player.click('[data-ink=pointer]');
  await move(player, start); await hasInk(gm, true); await shot(gm, perspective + '-point');
  await move(player, end, 5); await shot(gm, perspective + '-point-moved');
  await player.click('[data-ink=arrow]'); await hasInk(gm, false);
  await move(player, start); await player.mouse.down(); await move(player, end, 5);
  await shot(player, perspective + '-drawing'); await player.mouse.up(); await hasInk(gm, true);
  await player.click('[data-ink=cell]'); await player.mouse.click(...end);
  await player.click('[data-ink=pen]');
  await move(player, await at(player, { x: -3, z: 1 })); await player.mouse.down();
  for (const [x, z] of [[-2,2], [-1,1], [0,2], [1,1]]) await move(player, await at(player, { x, z }), 6);
  await player.mouse.up();
  await move(gm, await at(gm, a));
  await gm.locator('#mark-author').waitFor();
  assert.match(await gm.textContent('#mark-author'), flat ? /Ива/ : /Разведчик/);
  await shot(gm, perspective + '-author');
  await player.reload();
  await player.waitForFunction(() => document.getElementById('roster-count').textContent === '2');
  await hasInk(player, true); await shot(player, perspective + '-restored');
  if (flat) {
    await player.click('#roster-toggle');
    assert.equal(await player.inputValue('#profile-name'), 'Ива');
    assert.equal(await player.locator('#profile-colors button[aria-pressed=true]').getAttribute('title'), 'Мятный');
    await player.click('#roster-toggle');
  }
  await player.click('[data-tool=marker]'); await player.click('[data-ink=erase]');
  await player.mouse.click(...start);
  await gm.locator('#mark-author').waitFor({ state: 'hidden' });
  await shot(gm, perspective + '-erased');
  await player.click('[data-tool=select]');
  await player.mouse.click(...await at(player, { ...pos, y: flat ? .055 : .94 }));
  await selected(gm, true); await shot(gm, perspective + '-outline');
  if (flat) {
    await gm.mouse.click(...await at(gm, { ...pos, y: .055 }));
    await shot(player, '2d-second-selection');
    await gm.mouse.click(...await at(gm, a));
    await shot(player, '2d-first-selection');
  }
  await player.mouse.click(...start); await selected(gm, false); await shot(gm, perspective + '-deselected');
  await player.mouse.click(...await at(player, { ...pos, y: flat ? .055 : .94 }));
  await selected(gm, true);
  await player.close();
  await gm.waitForFunction(() => document.getElementById('roster-count').textContent === '1');
  await selected(gm, false);
  if (flat) {
    await gm.setViewportSize({ width: 800, height: 560 });
    await gm.click('#roster-toggle'); await shot(gm, '04-left');
  }
  await gm.close();
}
try {
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  await run('2d');
  if (!baseline) await run('3d');
  assert.deepEqual(errors, []);
  console.log('Table smoke passed');
} finally { await browser?.close(); await service.close(); }
