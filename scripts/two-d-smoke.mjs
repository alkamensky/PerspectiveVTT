import assert from 'node:assert/strict';
import { _electron, chromium } from 'playwright';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDefaultLibrary } from '../server/library.mjs';
import { makeScene, makeFigure } from '../src/core/project.js';
import { createFolder } from '../src/core/libraryFolders.js';
import { nearestCell } from '../src/grids.js';
import { characterScenario } from './character-scenario.mjs';
import { handlesScenario, modelHandlesScenario } from './handles-scenario.mjs';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
const temp = await mkdtemp(join(root, 'artifacts', 'two-d-'));
const assets = join(temp, 'assets'), base = 'http://127.0.0.1:5196';
const library = await openDefaultLibrary(assets);
await library.folder.putAsset({ id: 'animated-robot', name: 'Animated robot.glb', kind: 'figure', blob: new Blob([await readFile(join(root, 'examples', 'demo-animated-robot.glb'))]) });
const legacy = makeScene('Объёмная сцена', undefined, true); delete legacy.config.perspective;
legacy.figures.push(makeFigure('glb', 'Анимированный робот', { x: 0, y: 0, z: 0 }, 'animated-robot'));
const fixture = { version: 1, activeId: legacy.id, scenes: [legacy] };
const squad = createFolder(fixture, 'characters', 'Отряд');
await library.folder.saveProject(fixture);
const env = { ...process.env, PERSPECTIVEVTT_USER_DATA: join(temp, 'profile'), PERSPECTIVEVTT_CAMPAIGNS: join(temp, 'campaigns'), HOLLOWTABLE_ASSETS: assets,
  HOLLOWTABLE_ROOMS: join(temp, 'rooms'), PORT: '5196', ROOM_PORT: '0', ROOM_HOST: '127.0.0.1', HOLLOWTABLE_EXTERNAL_CHECK: '0', HOLLOWTABLE_OPEN_BROWSER: '0' };
delete env.ELECTRON_RUN_AS_NODE;
const errors = []; let desktop, browser, page;
const currentProject = async () => (await fetch(base + '/api/library/project')).json();
async function waitSaved(predicate) {
  for (let i = 0; i < 100; i++) { const project = await currentProject(); if (predicate(project)) return project; await new Promise(resolve => setTimeout(resolve, 80)); }
  throw new Error('Project did not reach expected state');
}
async function tableReady(target, name, mode) {
  await target.waitForFunction(({ name, mode }) => document.querySelector('#active-title')?.textContent === name
    && document.querySelector('#app')?.dataset.perspective === mode && document.querySelector('#fatal-error')?.hidden, { name, mode });
}
async function sceneMenu(name, mode) {
  await page.locator('#active-scene-button').click(); await page.locator('.scene-choice').filter({ hasText: name }).click();
  await tableReady(page, name, mode);
}
async function screenPoint(target, position) {
  await target.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  return target.evaluate(position => {
    const B = window.BABYLON, engine = B.EngineStore.Instances.find(e => e.getRenderingCanvas()?.id === 'render-canvas'), scene = engine.scenes[0];
    const viewport = scene.activeCamera.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight());
    const point = B.Vector3.Project(new B.Vector3(position.x, .06, position.z), B.Matrix.Identity(), scene.getTransformMatrix(), viewport);
    const rect = engine.getRenderingCanvas().getBoundingClientRect();
    return { x: rect.left + point.x * rect.width / engine.getRenderWidth(), y: rect.top + point.y * rect.height / engine.getRenderHeight() };
  }, position);
}
async function drag(target, from, to) {
  const empty = await screenPoint(target, { x: 0, z: 0 });
  await target.mouse.click(empty.x, empty.y);
  const a = await screenPoint(target, from), b = await screenPoint(target, to);
  await target.mouse.move(a.x, a.y); await target.mouse.down(); await target.mouse.move(b.x, b.y, { steps: 12 }); await target.mouse.up();
}
async function launch() {
  desktop = await _electron.launch({ executablePath: process.env.DESKTOP_EXECUTABLE || join(root, 'node_modules', 'electron', 'dist', 'electron.exe'),
    args: process.env.DESKTOP_EXECUTABLE ? [] : [root], env, timeout: 45000 });
  const menu = await desktop.firstWindow({timeout:60000}); await menu.locator('.campaign-open').first().waitFor();
  const opened = desktop.waitForEvent('window'); await menu.locator('.campaign-open').first().click(); page = await opened;
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' && /compile.*effect|shader.*error/i.test(message.text())) errors.push(message.text()); });
  await page.waitForFunction(() => !document.querySelector('#return-main-menu')?.hidden && document.querySelector('#active-title')?.textContent !== 'Загрузка...');
}
async function exit() {
  const closed = desktop.waitForEvent('close'); await desktop.evaluate(({ app }) => app.quit()); await closed; desktop = null;
}
try {
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge' });
  const drawing = await browser.newPage();
  for (const kind of ['map', 'token', 'east']) {
    const data = await drawing.evaluate(kind => {
      const canvas = document.createElement('canvas'); canvas.width = kind === 'map' ? 1600 : kind === 'east' ? 800 : 256; canvas.height = kind === 'token' ? 256 : 1000;
      const c = canvas.getContext('2d');
      if (kind === 'map') {
        c.fillStyle = '#252d32'; c.fillRect(0, 0, 1600, 1000);
        c.fillStyle = '#a7a797'; c.fillRect(100, 100, 1400, 800);
        c.fillStyle = '#767f7b'; c.fillRect(200, 200, 400, 300); c.fillRect(900, 200, 400, 300); c.fillRect(500, 650, 600, 150);
        c.strokeStyle = '#434c4c'; c.lineWidth = 12; c.strokeRect(100, 100, 1400, 800); c.strokeRect(200, 200, 400, 300); c.strokeRect(900, 200, 400, 300);
        c.fillStyle = '#dfd6bc'; c.font = '48px sans-serif'; c.fillText('NORTH', 120, 165);
      } else if (kind === 'east') {
        c.fillStyle = '#67564b'; c.fillRect(0,0,800,1000); c.fillStyle = '#a58d75'; c.fillRect(40,40,720,920);
        c.fillStyle = '#705f51'; c.fillRect(100,200,600,250); c.fillRect(100,600,600,250);
        c.fillStyle = '#efe5c9'; c.font = '48px sans-serif'; c.fillText('EAST', 80, 130);
      } else {
        c.fillStyle = '#16414f'; c.beginPath(); c.arc(128, 128, 119, 0, Math.PI * 2); c.fill();
        c.strokeStyle = '#e9bc7e'; c.lineWidth = 10; c.stroke(); c.fillStyle = '#efdfbc'; c.font = 'bold 132px sans-serif'; c.textAlign = 'center'; c.fillText('R', 128, 177);
      }
      return canvas.toDataURL('image/png').split(',')[1];
    }, kind);
    await writeFile(join(temp, kind + '.png'), Buffer.from(data, 'base64'));
  }
  await drawing.close(); await launch();
  await tableReady(page, legacy.name, '3d');
  await page.locator('#dock-library').click(); await page.locator('[data-library-category=scenes]').click(); await page.locator('#library-add').click();
  await page.locator('#new-scene-form [name=name]').fill('Каменный зал');
  await page.locator('#new-scene-form [name=perspective]').selectOption('2d');
  await page.locator('#new-scene-form [name=cols]').fill('16'); await page.locator('#new-scene-form [name=rows]').fill('10');
  await page.locator('#asset-batch-input').setInputFiles(join(temp, 'map.png'));
  await page.locator('#new-scene-form [type=submit]').click(); await page.locator('#asset-add-backdrop').waitFor({ state: 'hidden' });
  await page.locator('.library-asset-card').filter({ hasText: 'Каменный зал' }).locator('.library-use').click();
  await tableReady(page, 'Каменный зал', '2d');
  let glbRequests = 0; page.on('request', request => { if (request.url().includes('/api/library/assets/animated-robot')) glbRequests++; });
  await page.locator('#dock-library').click(); await page.locator('[data-library-category=characters]').click(); await page.locator('#library-add').click();
  await page.locator('#asset-batch-input').setInputFiles(join(temp, 'token.png'));
  await page.locator('#asset-import-name').fill('Разведчик');
  assert.equal(await page.locator('#add-assets-form').evaluate(form => form.checkValidity()), true, 'Image imports must not validate hidden 3D size settings');
  await page.locator('#add-assets-form [type=submit]').click();
  await page.locator('#asset-add-backdrop').waitFor({ state: 'hidden' });
  const scoutArt = page.locator('.library-asset-card').filter({ hasText: 'Разведчик' }).locator('.library-card-art');
  const scoutAsset = JSON.parse(await scoutArt.getAttribute('data-asset'));
  await scoutArt.dragTo(page.locator(`.library-folder-card[data-folder-id="${squad.id}"]`));
  await waitSaved(p => p.libraryMembership?.characters?.[scoutAsset.id] === squad.id);
  await page.locator(`.library-folder-card[data-folder-id="${squad.id}"]`).click();
  await page.locator('.library-asset-card').filter({ hasText: 'Разведчик' }).locator('.library-use').click();
  let saved = await waitSaved(p => p.scenes.find(s => s.id === p.activeId)?.figures.length === 1);
  const flatId = saved.activeId, tokenId = saved.scenes.find(s => s.id === flatId).figures[0].id;
  assert.equal(saved.scenes.find(s => s.id === flatId).figures[0].kind, 'token');
  await page.locator('#dock-library').click(); await page.locator('[data-library-category=characters]').click();
  await page.locator('.folder-breadcrumb').click();
  await page.locator('.library-asset-card').filter({ hasText: 'Animated robot' }).locator('.library-use').click();
  await waitSaved(p => p.scenes.find(s => s.id === flatId).figures.length === 2);
  assert.equal(glbRequests, 0, '2D scene and library must not load GLB resources');
  const start = saved.scenes.find(s => s.id === flatId).figures[0].position;
  await drag(page, start, { x: start.x + 2, z: start.z + 1 });
  saved = await waitSaved(p => p.scenes.find(s => s.id === flatId).figures[0].position.x !== start.x);
  assert.equal(saved.scenes.find(s => s.id === flatId).figures[0].position.x, start.x + 2);
  const before = await page.evaluate(() => {
    const s = window.BABYLON.EngineStore.Instances.find(e => e.getRenderingCanvas()?.id === 'render-canvas').scenes[0];
    return { rotation: s.activeCamera.rotation.asArray(), mode: s.activeCamera.mode, width: s.activeCamera.orthoRight - s.activeCamera.orthoLeft };
  });
  assert.equal(before.mode, 1);
  await page.mouse.move(750, 420); await page.mouse.wheel(0, -200); await page.waitForTimeout(100);
  await page.mouse.down({ button: 'right' }); await page.mouse.move(830, 460); await page.mouse.up({ button: 'right' });
  const after = await page.evaluate(() => {
    const s = window.BABYLON.EngineStore.Instances.find(e => e.getRenderingCanvas()?.id === 'render-canvas').scenes[0];
    return { rotation: s.activeCamera.rotation.asArray(), width: s.activeCamera.orthoRight - s.activeCamera.orthoLeft };
  });
  assert.deepEqual(after.rotation, before.rotation); assert.ok(after.width < before.width);
  await page.locator('#camera-reset').click();
  const token = saved.scenes.find(s => s.id === flatId).figures[0]; const point = await screenPoint(page, token.position);
  await page.mouse.click(point.x, point.y);
  await page.locator('#figure-actions').waitFor();
  assert.equal(await page.locator('#handle-follow').isVisible(), false);
  assert.equal(await page.locator('#handle-animation').isVisible(), false);
  await page.locator('#selected-edit').click();
  await page.locator('#object-scale').fill('1.5'); await page.locator('#object-scale').dispatchEvent('change');
  await page.locator('#object-rotation').fill('45'); await page.locator('#object-rotation').dispatchEvent('change');
  await page.locator('#close-properties').click();
  await page.locator('#toggle-grid').click();
  await waitSaved(p => p.scenes.find(s => s.id === flatId).config.showGrid === false);
  await page.locator('#toggle-grid').click();
  await page.screenshot({ path: join(root, 'artifacts', 'perspective-vtt-2d.png') });
  await characterScenario({ page, root, temp, currentProject, waitSaved, flatId, tokenId });
  await page.locator('#open-network').click(); await page.locator('#network-create').click();
  await page.locator('#network-connected').waitFor();
  const credentials = await page.evaluate(() => JSON.parse(sessionStorage.getItem('hollowtable-room-session-v1')));
  await page.locator('#close-network').click();
  const player = await browser.newPage(); player.on('pageerror', error => errors.push(error.message));
  await player.goto(credentials.base + '/?room=' + credentials.id + '#invite=' + credentials.inviteToken);
  await player.locator('#room-player-name').fill('Игрок 2D'); await player.locator('#room-join-submit').click();
  await tableReady(player, 'Каменный зал', '2d');
  // The scene title precedes asset delivery and the connected player session.
  await player.waitForFunction(id => {
    const engine = window.BABYLON?.EngineStore.Instances.find(e => e.getRenderingCanvas()?.id === 'render-canvas');
    const token = engine?.scenes[0]?.getMeshByName('token:' + id);
    return document.getElementById('network-indicator')?.textContent === 'В комнате' &&
      token?.isReady() && token.isEnabled() && token.isPickable && token.material?.diffuseTexture?.isReady();
  }, tokenId);
  assert.equal(await player.locator('#grid-settings').isVisible(), false);
  assert.equal(await player.locator('[data-tool=maps]').isVisible(), false);
  const current = (await currentProject()).scenes.find(s => s.id === flatId).figures.find(f => f.id === tokenId);
  await drag(player, current.position, { x: current.position.x + 1, z: current.position.z });
  await waitSaved(p => p.scenes.find(s => s.id === flatId).figures.find(f => f.id === tokenId).position.x === current.position.x + 1);
  // Tune a dense global hex lattice without changing map geometry or token positions.
  const beforeGrid = await currentProject(), beforeFlat = beforeGrid.scenes.find(s => s.id === flatId);
  await page.locator('#grid-settings').click();
  await page.locator('#grid-geometry').selectOption('hex'); await page.locator('#grid-size').fill('0.1');
  await page.locator('#close-grid-settings').click();
  assert.equal((await currentProject()).scenes.find(s => s.id === flatId).config.grid, 'square', 'Cancel must preserve saved grid');
  await page.locator('#grid-settings').click(); await page.locator('#grid-geometry').selectOption('hex');
  await page.locator('#grid-size').fill('0.5'); await page.locator('#grid-offset-x').fill('0.125'); await page.locator('#grid-offset-z').fill('-0.125');
  await page.screenshot({ path: join(root, 'artifacts', 'perspective-vtt-grid-settings.png') });
  await page.locator('#grid-settings-form [type=submit]').click();
  let tiled = await waitSaved(p => p.scenes.find(s => s.id === flatId).config.cellSize === .5);
  assert.deepEqual(tiled.scenes.find(s => s.id === flatId).figures, beforeFlat.figures);
  assert.equal(tiled.scenes.find(s => s.id === flatId).config.mapWidth, 16);
  assert.equal(tiled.scenes.find(s => s.id === flatId).config.mapHeight, 10);
  await page.locator('#dock-library').click(); await page.locator('[data-library-category=maps]').click(); await page.locator('#library-add').click();
  await page.locator('#asset-batch-input').setInputFiles(join(temp, 'east.png')); await page.locator('#asset-import-name').fill('Восточный корпус');
  await page.locator('#add-assets-form [type=submit]').click(); await page.locator('#asset-add-backdrop').waitFor({ state: 'hidden' });
  await page.locator('#close-library').click(); await page.locator('[data-category=maps]').click();
  await page.mouse.move(700,400); await page.mouse.wheel(0,500); await page.mouse.wheel(0,500);
  const drop = await screenPoint(page, { x: 16, z: 0 });
  await page.locator('#shelf-content [data-asset]').filter({ hasText: 'Восточный корпус' }).dragTo(page.locator('#render-canvas'), { targetPosition: { x: drop.x, y: drop.y } });
  tiled = await waitSaved(p => p.scenes.find(s => s.id === flatId).figures.some(f => f.kind === 'map-tile'));
  const mapTile = tiled.scenes.find(s => s.id === flatId).figures.find(f => f.kind === 'map-tile');
  assert.deepEqual(mapTile.mapSize, { width: 16, height: 20 }); assert.equal(mapTile.category, 'maps');
  assert.equal(tiled.scenes.find(s => s.id === flatId).config.imageId, beforeFlat.config.imageId, 'Dropping another map must preserve the main map');
  await page.locator('#selected-edit').click();
  await page.locator('#object-scale').fill('0.5'); await page.locator('#object-scale').dispatchEvent('change');
  await page.locator('#object-map-width').fill('10'); await page.locator('#object-map-width').dispatchEvent('change');
  assert.equal(Number(await page.locator('#object-map-height').inputValue()), 12.5, 'Map resizing must preserve aspect ratio');
  await page.locator('#object-map-width').fill('8'); await page.locator('#object-map-width').dispatchEvent('change');
  await page.locator('[data-map-attach=right]').click(); await page.locator('#close-properties').click();
  await waitSaved(p => p.scenes.find(s => s.id === flatId).figures.find(f => f.id === mapTile.id).position.x === 12);
  await page.locator('#camera-reset').click();
  await drag(page, { x: 12, z: 0 }, { x: 12.1, z: .1 });
  await waitSaved(p => p.scenes.find(s => s.id === flatId).figures.find(f => f.id === mapTile.id).position.x === 12);
  await player.waitForFunction(id => {
    const e = window.BABYLON.EngineStore.Instances.find(e => e.getRenderingCanvas()?.id === 'render-canvas');
    return e.scenes[0].getMeshByName('map-tile:' + id)?.isEnabled();
  }, mapTile.id);
  await page.locator('[data-tool=select]').click();
  tiled = await currentProject(); let active = tiled.scenes.find(s => s.id === flatId), movable = active.figures.find(f => f.id === tokenId);
  await handlesScenario({page,player,screenPoint,currentProject,waitSaved,flatId,tokenId,mapTile,root,drag});
  const destination = nearestCell(active.config, 12, 1);
  await drag(page, movable.position, destination);
  await waitSaved(p => p.scenes.find(s => s.id === flatId).figures.find(f => f.id === tokenId).position.x === destination.x);
  await player.locator('#camera-reset').click();
  await player.mouse.move(700,400); await player.mouse.wheel(0,300);
  const tablePoint = nearestCell(active.config, 18, 2);
  await drag(player, destination, tablePoint);
  await waitSaved(p => p.scenes.find(s => s.id === flatId).figures.find(f => f.id === tokenId).position.x === tablePoint.x);
  await page.locator('[data-tool=maps]').click();
  const mapCenter = await screenPoint(page, { x: 12, z: 0 }); await page.mouse.click(mapCenter.x, mapCenter.y);
  await page.locator('#selected-edit').click(); await page.locator('#duplicate-item').click();
  await waitSaved(p => p.scenes.find(s => s.id === flatId).figures.filter(f => f.kind === 'map-tile').length === 2);
  await page.locator('#delete-item').click();
  await waitSaved(p => p.scenes.find(s => s.id === flatId).figures.filter(f => f.kind === 'map-tile').length === 1);
  await page.locator('[data-tool=select]').click();
  await page.mouse.move(700,400); await page.mouse.wheel(0,150);
  const gridMaterials = await page.evaluate(() => {
    const scene = window.BABYLON.EngineStore.Instances.find(e => e.getRenderingCanvas()?.id === 'render-canvas').scenes[0];
    return scene.meshes.filter(m => m.name === 'map-grid').map(m => ({ vertices: m.getTotalVertices(), material: m.material.uniqueId }));
  });
  assert.equal(gridMaterials.length, 2); assert.ok(gridMaterials.every(m => m.vertices === 4 && m.material === gridMaterials[0].material));
  await page.mouse.click(710,100); await page.waitForTimeout(600);
  await page.screenshot({ path: join(root, 'artifacts', 'perspective-vtt-map-tiles.png') });
  await sceneMenu('Объёмная сцена', '3d'); await tableReady(player, 'Объёмная сцена', '3d');
  await page.waitForFunction(() => window.BABYLON.EngineStore.Instances.find(e => e.getRenderingCanvas()?.id === 'render-canvas').scenes[0].animationGroups.length >= 2);
  assert.ok(glbRequests > 0);
  await modelHandlesScenario({page,player,currentProject,waitSaved,root});
  await sceneMenu('Каменный зал', '2d'); await tableReady(player, 'Каменный зал', '2d');
  await exit(); await launch(); await tableReady(page, 'Каменный зал', '2d');
  saved = await currentProject(); const restored = saved.scenes.find(s => s.id === flatId).figures.find(f => f.id === tokenId);
  assert.equal(restored.scale, 1.5); assert.equal(restored.rotation, 45);
  const reopened = saved.scenes.find(s => s.id === flatId);
  assert.equal(reopened.config.cellSize, .5); assert.equal(reopened.config.grid, 'hex');
  assert.equal(reopened.figures.find(f => f.id === mapTile.id).scale, .5);
  await exit(); assert.deepEqual(errors, []);
  console.log('2D passed: legacy 3D, image imports and folders, token controls, editable hex grid and cancel, independent map scale, map drag/drop and edge attachment, shared clipped GPU grid, tokens across maps and empty table, browser synchronization, 2D/3D switching, original animations and restart.');
  console.log('Test data: ' + temp);
} catch (error) {
  console.error(error);
  await page?.screenshot({ path: join(root, 'artifacts', 'two-d-failure.png') }).catch(() => {});
  throw error;
} finally { await browser?.close(); if (desktop) await desktop.evaluate(({ app }) => app.exit()); }
