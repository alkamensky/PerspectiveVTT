import assert from 'node:assert/strict';
import { _electron, chromium } from 'playwright';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeScene } from '../src/core/project.js';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
await mkdir(join(root, 'artifacts'), { recursive: true });
const temporary = await mkdtemp(join(root, 'artifacts', 'desktop-smoke-'));
const profile = join(temporary, 'profile'), assets = join(temporary, 'assets');
await mkdir(profile); await mkdir(assets);
const scene = makeScene('Настольная проверка');
scene.figures = [];
await writeFile(join(assets, 'project.json'), JSON.stringify({ version: 1, activeId: scene.id, scenes: [scene] }));
const executablePath = process.env.DESKTOP_EXECUTABLE || join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
const args = process.env.DESKTOP_EXECUTABLE ? [] : [root];
const env = { ...process.env, PERSPECTIVEVTT_USER_DATA: profile, HOLLOWTABLE_ASSETS: assets,
  PERSPECTIVEVTT_CAMPAIGNS: join(temporary, 'campaigns'),
  HOLLOWTABLE_ROOMS: join(temporary, 'rooms'), PORT: '5196', ROOM_PORT: '0', ROOM_HOST: '127.0.0.1',
  HOLLOWTABLE_EXTERNAL_CHECK: '0', HOLLOWTABLE_OPEN_BROWSER: '0' };
// A parent may set this for Node CLI helpers; Electron's main process must not inherit it.
delete env.ELECTRON_RUN_AS_NODE;
let desktop, browser;
const errors = [];
async function launch() {
  desktop = await _electron.launch({ executablePath, args, env, timeout: 45000 });
  const menu = await desktop.firstWindow();
  menu.on('pageerror', error => errors.push(error.message));
  await menu.locator('.campaign-open').first().waitFor();
  const opened = desktop.waitForEvent('window');
  await menu.locator('.campaign-open').first().click();
  const page = await opened;
  page.on('pageerror', error => errors.push(error.message));
  await page.locator('#active-title').filter({ hasText: /Настольная проверка|Сохранено перед выходом/ }).waitFor({ timeout: 45000 });
  await page.waitForFunction(() => !!window.perspectiveDesktop && window.BABYLON?.EngineStore.LastCreatedScene?.getMeshByName('floor'));
  return page;
}
async function close() {
  const exited = desktop.waitForEvent('close');
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(window => window.isVisible()).close());
  await exited;
  desktop = null;
  await assert.rejects(fetch('http://127.0.0.1:5196/api/library/status'), 'Local server must stop with the app');
}
try {
  let page = await launch();
  assert.equal(await page.title(), 'PerspectiveVTT — Virtual Tabletop');
  assert.equal(await page.evaluate(() => typeof window.require), 'undefined');
  assert.equal(await page.evaluate(() => typeof window.process), 'undefined');
  const preferences = await desktop.evaluate(({ BrowserWindow }) => {
    const p = BrowserWindow.getAllWindows().find(window => window.isVisible()).webContents.getLastWebPreferences();
    return { sandbox: p.sandbox, contextIsolation: p.contextIsolation, nodeIntegration: p.nodeIntegration };
  });
  assert.deepEqual(preferences, { sandbox: true, contextIsolation: true, nodeIntegration: false });
  // Verify packaged worker + WASM in the real sandbox, without requiring an npm runtime.
  const demo = await readFile(join(root, 'examples', 'demo-animated-robot.glb'));
  const animationCount = await page.evaluate(async data => {
    const bytes = Uint8Array.fromBase64(data).buffer;
    const worker = new Worker('/src/network/model-worker.js', { type: 'module' });
    try {
      const copy = await new Promise((resolve, reject) => {
        worker.onmessage = event => resolve(event.data);
        worker.onerror = event => reject(Error(event.message));
        worker.postMessage({ bytes, kind: 'figure' }, [bytes]);
      });
      if (!copy) throw Error('Packaged model worker failed');
      const B = window.BABYLON;
      const container = await B.SceneLoader.LoadAssetContainerAsync('file:', new Uint8Array(await copy.arrayBuffer()), B.EngineStore.LastCreatedScene, undefined, '.glb');
      const count = container.animationGroups.length;
      container.dispose();
      return count;
    } finally { worker.terminate(); }
  }, demo.toString('base64'));
  assert.ok(animationCount > 0);
  const base = new URL(page.url()).origin;
  const setup = await (await fetch(base + '/api/multiplayer/setup')).json();
  assert.ok(setup.url);
  await page.waitForFunction(() => !!document.getElementById('open-extensions').onclick);
  await page.locator('#extensions-toggle').click();
  await page.locator('#open-extensions').click();
  await page.getByRole('switch', { name: 'Инициатива и HP' }).waitFor();
  const saved = page.waitForResponse(response => response.url().endsWith('/api/library/project') &&
    response.request().method() === 'PUT' && response.request().postDataJSON().extensions?.length === 1);
  await page.getByRole('switch', { name: 'Архив', checked: false }).click();
  await page.locator('#close-extensions').click();
  assert.ok((await saved).ok());
  await page.locator('.archive-folder').waitFor();
  await page.keyboard.press('Control+Shift+s');
  await page.locator('.archive-window[data-mode=select] canvas').waitFor();
  await page.mouse.move(240, 160); await page.mouse.down();
  await page.mouse.move(760, 500); await page.mouse.up();
  await page.locator('.archive-window .title').fill('Личный снимок ведущего');
  await page.locator('.archive-window .save').click();
  await page.locator('.archive-window nav button').waitFor();
  await page.keyboard.press('Escape');
  const project = await (await fetch(base + '/api/library/project')).json();
  assert.ok(!JSON.stringify(project).includes('Личный снимок ведущего'));
  const created = await fetch(setup.url + '/api/rooms', { method: 'POST', headers: { Authorization: 'Bearer ' + setup.key, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Desktop room', project }) });
  assert.equal(created.status, 201);
  const owner = await created.json();
  const roomOrigin = setup.url;
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge' });
  const player = await browser.newPage();
  player.on('pageerror', error => errors.push(error.message));
  await player.goto(roomOrigin + '/?room=' + owner.id + '#invite=' + owner.inviteToken);
  await player.locator('#room-player-name').fill('Игрок из браузера');
  await player.locator('#room-join-submit').click();
  await player.locator('#active-title').filter({ hasText: 'Настольная проверка' }).waitFor({ timeout: 45000 });
  await player.locator('.archive-dock [aria-label="Архив"]').click();
  await player.locator('.archive-window .empty').waitFor();
  await page.screenshot({ path: join(root, 'artifacts', 'perspective-vtt-electron.png') });
  // Edit through the normal UI and close immediately after submitting.
  await page.locator('#dock-library').click();
  await page.locator('#library-backdrop').waitFor();
  await page.locator('[data-library-category=scenes]').click();
  const name = page.getByRole('textbox', { name: 'Название папки' });
  const create = page.locator('.folder-create');
  await create.click();
  assert.ok(await name.isVisible(), 'Create folder must open a name field in Electron');
  await name.fill('   ');
  assert.ok(await page.getByRole('button', { name: 'Создать', exact: true }).isDisabled());
  await name.press('Escape');
  assert.ok(await create.isVisible());
  assert.equal(await page.locator('.library-folder-card').count(), 0);
  await create.click();
  await name.fill('  Тест  ');
  await name.press('Enter');
  await page.getByRole('button', { name: 'Папка Тест', exact: true }).click();
  await page.getByTitle('Переименовать папку').click();
  assert.equal(await name.inputValue(), 'Тест');
  await name.fill('Главы');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await page.locator('.folder-breadcrumb').click();
  await page.getByRole('button', { name: 'Папка Главы', exact: true }).waitFor();
  await page.locator('.library-edit').first().click();
  await page.locator('#edit-scene-form [name=name]').fill('Сохранено перед выходом');
  await page.locator('#edit-scene-form [type=submit]').click();
  await close();
  assert.equal(JSON.parse(await readFile(join(assets, 'project.json'), 'utf8')).scenes[0].name, 'Сохранено перед выходом');
  await assert.rejects(fetch(roomOrigin + '/api/rooms/status'), 'Player server must stop with the app');
  await browser.close(); browser = null;
  page = await launch();
  assert.equal(await page.locator('#active-title').textContent(), 'Сохранено перед выходом');
  await page.locator('#dock-library').click();
  await page.locator('[data-library-category=scenes]').click();
  await page.getByRole('button', { name: 'Папка Главы', exact: true }).waitFor();
  await page.locator('#close-library').click();
  await page.locator('.archive-dock [aria-label="Архив"]').click();
  await page.locator('.archive-window .workbench img').evaluate(img => img.decode());
  assert.equal(await page.locator('.archive-window .details strong').textContent(), 'Личный снимок ведущего');
  await page.screenshot({ path: join(root, 'artifacts', 'archive-desktop-restart.png') });
  await close();
  assert.deepEqual(errors, []);
  console.log('Desktop smoke passed: isolated renderer, existing library, browser player, save-on-close, restart, both servers stopped.');
  console.log('Test data: ' + temporary);
} finally {
  await browser?.close();
  await desktop?.close();
}
