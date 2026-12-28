// Optional real-browser smoke test: install playwright separately or set PLAYWRIGHT_MODULE.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { checkCamera } from './camera-browser-check.mjs';
import { checkFolder } from './folder-browser-check.mjs';
import { checkLibraryFolders } from './library-folders-browser-check.mjs';
import { dragModelFromLibrary, checkShelfCancellation } from './placement-browser-check.mjs';
import { checkBases } from './bases-browser-check.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = new URL('../', import.meta.url);
const temporary = await mkdtemp(join(tmpdir(), 'hollowtable-smoke-'));
const server = spawn(process.execPath, ['server.mjs'], {
  cwd: fileURLToPath(root), env: { ...process.env, PORT: '5198', HOLLOWTABLE_ASSETS: temporary }, stdio: 'ignore', windowsHide: true,
});
let browser;
async function waitForFigureCount(count) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const project = await (await fetch('http://127.0.0.1:5198/api/library/project')).json();
    if (project.scenes[0].figures.length === count) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Project did not save ${count} figures`);
}
try {
  for (let attempt = 0; attempt < 30; attempt++) {
    try { if ((await fetch('http://127.0.0.1:5198')).ok) break; } catch {}
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  await page.addInitScript(() => sessionStorage.setItem('hollowtable-0.5-welcome', '1'));
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:5198');
  await page.getByText('Первая экспедиция', { exact: true }).first().waitFor();
  await page.waitForFunction(() => {
    const scene = window.BABYLON.EngineStore.Instances.flatMap(engine => engine.scenes).find(scene => scene.getMeshByName('floor'));
    const sky = scene?.getMeshByName('space-background');
    return !!sky && sky.isPickable === false && sky.material.isReady(sky);
  });
  await mkdir(new URL('artifacts/figure-menu/', root), { recursive: true });
  await page.screenshot({ path: fileURLToPath(new URL('artifacts/space-background.png', root)) });
  assert.equal(await page.evaluate(() => localStorage.getItem('three-d-owlbear-scenes-v1')), null);
  assert.equal((await (await fetch('http://127.0.0.1:5198/api/library/status')).json()).path, temporary);
  await checkCamera(page);
  await page.locator('#dock-library').click();
  await page.locator('[data-library-category=scenes]').click();
  await page.locator('.library-asset-card').first().waitFor();
  assert.equal(await page.locator('#library-body form').count(), 0);
  await mkdir(new URL('artifacts/', root), { recursive: true });
  await page.screenshot({ path: fileURLToPath(new URL('artifacts/library-browser.png', root)) });
  await page.locator('#library-add').click();
  await page.locator('#new-scene-form').waitFor();
  await page.screenshot({ path: fileURLToPath(new URL('artifacts/library-add.png', root)) });
  assert.equal(await page.locator('.library-asset-card').count(), 1);
  await page.locator('#asset-add-back').click();
  const transfer = await page.evaluateHandle(() => {
    const data = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aY/8AAAAASUVORK5CYII='), value => value.charCodeAt(0));
    const transfer = new DataTransfer();
    transfer.items.add(new File([data], 'map.png', { type: 'image/png' }));
    return transfer;
  });
  await page.locator('#library-add').dispatchEvent('drop', { dataTransfer: transfer });
  await page.locator('#new-scene-form [name=name]').fill('Новая карта');
  await page.locator('.pending-file').waitFor();
  await page.locator('#new-scene-form [type=submit]').click();
  await page.locator('#asset-add-backdrop').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('.library-asset-card').count(), 2);
  assert.equal(await page.locator('#active-title').textContent(), 'Первая экспедиция');
  await page.locator('#library-search').fill('Новая карта');
  await page.waitForFunction(() => document.querySelectorAll('.library-asset-card').length === 1);
  await page.locator('#library-search').fill('');
  await page.locator('[data-library-category=characters]').click();
  await page.locator('#library-add').click();
  const fbx = process.env.TEST_FBX || fileURLToPath(new URL('tests/fixtures/morph-test.fbx', root));
  await page.locator('#asset-batch-input').setInputFiles(fbx);
  await page.locator('#model-import-preview').waitFor();
  await page.locator('#asset-model-size').fill('1');
  await page.waitForFunction(() => document.getElementById('import-preview-dimensions').textContent.includes('× 1.00 ×'));
  await page.locator('#asset-model-size').fill('3');
  await page.waitForFunction(() => document.getElementById('import-preview-dimensions').textContent.includes('× 3.00 ×'));
  await page.screenshot({ path: fileURLToPath(new URL('artifacts/model-size-import.png', root)) });
  await page.locator('#asset-base-editor').click();
  await page.waitForFunction(() => window.BABYLON.EngineStore.Instances.some(engine => engine.getRenderingCanvas()?.id === 'base-preview-canvas' && engine.scenes.some(scene => scene.meshes.some(mesh => mesh.metadata?.figureId === 'base-editor-miniature' && !mesh.metadata?.miniatureBase && mesh.getTotalVertices?.() > 0))));
  assert.equal(await page.evaluate(async () => (await (await import('/src/storage.js')).listAssets('figure')).length), 0, 'Base preview must not import staged models into the library');
  await page.locator('#base-editor-apply').click();
  await page.locator('#asset-make-base').check();
  await page.locator('#add-assets-form [type=submit]').click();
  await page.locator('#asset-add-backdrop').waitFor({ state: 'hidden', timeout: 60000 });
  await page.locator('.library-asset-card .asset-format').filter({ hasText: '3D' }).first().waitFor();
  assert.equal(await page.evaluate(async () => (await (await import('/src/storage.js')).listAssets('figure'))[0]?.sourceFormat), 'FBX');
  await page.locator('.library-use').first().click();
  await waitForFigureCount(3);
  await page.waitForFunction(() => document.getElementById('save-status').textContent === '● Сохранено локально');
  assert.equal((await page.evaluate(async () => (await (await import('/src/storage.js')).loadProject()).scenes[0].figures.length)), 3);
  assert.equal((await page.evaluate(async () => (await (await import('/src/storage.js')).loadProject()).scenes[0].figures[2].base.enabled)), true);
  assert.equal((await page.evaluate(async () => (await (await import('/src/storage.js')).loadProject()).scenes[0].figures[2].modelSize.value)), 3);
  assert.ok(await page.evaluate(async () => {
    const scene = window.BABYLON.EngineStore.Instances.flatMap(engine => engine.scenes).find(scene => scene.getMeshByName('floor'));
    const figure = (await (await import('/src/storage.js')).loadProject()).scenes[0].figures[2];
    const visual = scene.getTransformNodeByName('visual:' + figure.id);
    const meshes = visual.getChildMeshes().filter(mesh => mesh.getTotalVertices() > 0);
    for (const mesh of meshes) mesh.computeWorldMatrix(true);
    const height = Math.max(...meshes.map(mesh => mesh.getBoundingInfo().boundingBox.maximumWorld.y)) - Math.min(...meshes.map(mesh => mesh.getBoundingInfo().boundingBox.minimumWorld.y));
    return Math.abs(height - 3) < .001;
  }));
  const clips = await page.locator('#figure-clips button').allTextContents();
  if (process.env.TEST_FBX) assert.ok(clips.length, 'FBX animations must survive conversion');
  if (clips.length) {
    await page.locator('#handle-animation').click();
    if (clips.length > 1) await page.locator('#figure-clips button').first().click();
    await page.waitForFunction(() => window.BABYLON.EngineStore.LastCreatedScene.animationGroups.some(group => group.isStarted));
  }
  await page.locator('#dock-library').click();
  await page.locator('[data-library-category=characters]').click();
  await page.locator('.library-asset-card .asset-format').filter({ hasText: '3D' }).first().waitFor();
  const placedId = await dragModelFromLibrary(page, 4);
  await waitForFigureCount(4);
  await page.waitForFunction(() => document.getElementById('save-status').textContent === '● Сохранено локально');
  assert.equal(JSON.parse(await readFile(join(temporary, 'project.json'), 'utf8')).scenes[0].figures.length, 4);
  assert.ok(JSON.parse(await readFile(join(temporary, 'project.json'), 'utf8')).scenes[0].figures.some(figure => figure.id === placedId));
  await checkShelfCancellation(page);
  await checkBases(page, fileURLToPath(new URL('artifacts/base-editor.png', root)));
  await page.setViewportSize({ width: 560, height: 800 });
  await page.locator('#dock-library').click();
  await page.locator('#library-add').click();
  assert.ok(await page.locator('.asset-add-modal').evaluate(element => element.getBoundingClientRect().right <= innerWidth));
  await page.locator('#asset-add-back').click();
  await page.reload();
  await page.getByText('Первая экспедиция', { exact: true }).first().waitFor();
  await page.locator('#dock-library').click();
  await page.locator('[data-library-category=characters]').click();
  await page.locator('.library-asset-card').first().waitFor();
  await page.locator('[data-library-category=scenes]').click();
  const newScene = page.locator('.library-asset-card').filter({ hasText: 'Новая карта' });
  await newScene.locator('.library-edit').click();
  await page.locator('#edit-scene-form [name=cols]').fill('32');
  await page.locator('#edit-scene-form [type=submit]').click();
  await page.locator('#asset-add-backdrop').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('#active-title').textContent(), 'Новая карта');
  await newScene.locator('.library-edit').click();
  page.once('dialog', dialog => dialog.accept());
  await page.locator('.scene-delete').click();
  await page.locator('#asset-add-backdrop').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('.library-asset-card').count(), 1);
  assert.equal(await page.locator('#active-title').textContent(), 'Первая экспедиция');
  await checkLibraryFolders(page, fileURLToPath(new URL('artifacts/compact-shelf.png', root)));
  await checkFolder(page);
  assert.deepEqual(errors, []);
  console.log('Browser checks passed: browse, staged upload, scene creation, search, FBX placement, animations, mobile layout, persistence. Clips:', clips);
} finally {
  await browser?.close();
  if (server.exitCode === null) { const stopped = once(server, 'exit'); server.kill(); await stopped; }
  if (!resolve(temporary).startsWith(resolve(tmpdir()) + sep)) throw new Error('Unexpected test directory');
  await rm(temporary, { recursive: true, force: true });
}
