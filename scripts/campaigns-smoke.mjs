import assert from 'node:assert/strict';
import { _electron, chromium } from 'playwright';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeScene } from '../src/core/project.js';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
await mkdir(join(root, 'artifacts'), { recursive: true });
const temporary = await mkdtemp(join(root, 'artifacts', 'campaigns-smoke-'));
const profile = join(temporary, 'profile'), assets = join(temporary, 'legacy');
await mkdir(profile); await mkdir(assets);
const scene = makeScene('Старая сцена');
await writeFile(join(assets, 'project.json'), JSON.stringify({ version: 1, activeId: scene.id, scenes: [scene] }));
const env = { ...process.env, PERSPECTIVEVTT_USER_DATA: profile, PERSPECTIVEVTT_CAMPAIGNS: join(temporary, 'campaigns'), HOLLOWTABLE_ASSETS: assets,
  HOLLOWTABLE_ROOMS: join(temporary, 'legacy-rooms'), PORT: '5196', ROOM_PORT: '0', ROOM_HOST: '127.0.0.1', HOLLOWTABLE_EXTERNAL_CHECK: '0', HOLLOWTABLE_OPEN_BROWSER: '0' };
delete env.ELECTRON_RUN_AS_NODE;
const executablePath = process.env.DESKTOP_EXECUTABLE || join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
let desktop, menu, browser;
const errors = [];
async function launch() {
  desktop = await _electron.launch({ executablePath, args: process.env.DESKTOP_EXECUTABLE ? [] : [root], env, timeout: 45000 });
  menu = await desktop.firstWindow();
  menu.on('pageerror', error => errors.push(error.message));
  await menu.locator('h1').filter({ hasText: 'Кампании' }).waitFor();
  await menu.locator('#campaign-loading').waitFor({ state: 'hidden' });
  assert.equal(await menu.evaluate(() => typeof window.BABYLON), 'undefined', 'Menu must not initialize the 3D engine');
  await assert.rejects(fetch('http://127.0.0.1:5196/api/library/status'), 'Menu must not run the game server');
}
async function waitForTable(opened) {
  const page = await opened;
  page.on('pageerror', error => errors.push(error.message));
  await page.locator('#return-main-menu').waitFor({ timeout: 45000 });
  await page.waitForFunction(() => !document.querySelector('#return-main-menu').hidden && document.querySelector('#active-title').textContent !== 'Загрузка...');
  assert.equal(await page.evaluate(() => typeof window.require), 'undefined');
  assert.equal(await page.evaluate(() => typeof window.process), 'undefined');
  return page;
}
async function create(name, systemLabel = '') {
  await menu.locator('#campaign-new').click();
  await menu.locator('#campaign-name').fill(name);
  await menu.locator('#campaign-system').fill(systemLabel);
  const opened = desktop.waitForEvent('window');
  await menu.locator('#campaign-submit').click();
  return waitForTable(opened);
}
async function open(name) {
  const opened = desktop.waitForEvent('window');
  await menu.locator('.campaign-open').filter({ has: menu.locator('.campaign-name', { hasText: name }) }).click();
  return waitForTable(opened);
}
async function home(page) {
  const closed = page.waitForEvent('close');
  await page.locator('#return-main-menu').click();
  await closed;
  await menu.waitForFunction(() => !document.hidden);
  await assert.rejects(fetch('http://127.0.0.1:5196/api/library/status'));
}
async function exit() {
  const closed = desktop.waitForEvent('close');
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(window => window.isVisible()).close());
  await closed; desktop = null;
}
const notes = createServer((request, response) => {
  response.setHeader('Access-Control-Allow-Origin', '*');
  if (request.url === '/manifest.json') {
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ manifestVersion: 1, apiVersion: 1, id: 'test.notes', version: '1', name: 'Заметки',
      description: 'Не показывать на плитке', icon: 'book', audience: 'gm', entry: 'index.html', permissions: ['scene.read', 'camera'] }));
  } else {
    response.setHeader('Content-Type', 'text/html');
    response.end('<p>Notes</p>');
  }
});
const toggle = (page, name, checked) => page.getByRole('switch', { name, checked, exact: true });
async function settings(page) {
  await page.locator('#extensions-toggle').click();
  await page.locator('#open-extensions').click();
  await page.locator('#extensions-list[aria-busy]').waitFor({ state: 'detached' });
  await toggle(page, 'Инициатива и HP').waitFor();
  await page.locator('#toast.show').waitFor({ state: 'hidden' });
  await page.mouse.move(10, 10);
}
async function snapshot(page, name) {
  assert.deepEqual(await page.locator('.module-switch').allTextContents(), ['Архив', 'Реплика', 'Инициатива и HP', 'Заметки']);
  const tiles = await page.locator('.module-tile').evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().top));
  assert.equal(new Set(tiles).size, 1);
  await page.mouse.move(10, 10);
  await page.screenshot({ path: join(root, 'artifacts', name + '.png') });
}
try {
  await new Promise(resolve => notes.listen(0, '127.0.0.1', resolve));
  await launch();
  assert.equal(await menu.locator('.campaign-row').count(), 1);
  assert.equal(await menu.locator('.campaign-last-opened').textContent(), 'Ещё не открывали');
  await menu.locator('.campaign-edit').click();
  await menu.locator('#campaign-name').fill('Старая кампания');
  await menu.locator('#campaign-system').fill('Своя игра');
  await menu.locator('#campaign-submit').click();
  await menu.locator('#campaign-dialog').waitFor({ state: 'hidden' });
  const old = await open('Старая кампания');
  assert.equal(await old.locator('#active-title').textContent(), 'Старая сцена');
  await home(old);
  let table = await create('Граница Ориона', 'Lancer');
  assert.equal(await table.locator('#active-title').textContent(), 'Первая сцена');
  await settings(table);
  assert.equal(await table.getByRole('switch', { checked: false }).count(), 3);
  await table.locator('#extension-source summary').click();
  await table.locator('#extension-url').fill('http://127.0.0.1:' + notes.address().port + '/manifest.json');
  await table.locator('#extension-install-form [type=submit]').click();
  await table.locator('.extension-permission input').last().uncheck();
  await table.getByRole('button', { name: 'Добавить с выбранными разрешениями' }).click();
  await toggle(table, 'Заметки', false).waitFor();
  await toggle(table, 'Архив', false).click();
  await toggle(table, 'Заметки', false).click();
  await toggle(table, 'Заметки', true).waitFor();
  await snapshot(table, 'catalog-first');
  await table.locator('#close-extensions').click();
  await table.evaluate(() => localStorage.setItem('campaign-isolation-check', 'Lancer'));
  await table.locator('#dock-library').click();
  await table.locator('[data-library-category=scenes]').click();
  await table.locator('.library-edit').first().click();
  await table.locator('#edit-scene-form [name=name]').fill('Ангар Lancer');
  await table.locator('#edit-scene-form [type=submit]').click();
  await table.locator('#asset-add-backdrop').waitFor({ state: 'hidden' });
  await table.locator('#close-library').click();
  await home(table);
  table = await create('Пепельный берег', 'Mörk Borg');
  assert.equal(await table.locator('#active-title').textContent(), 'Первая сцена');
  await settings(table);
  assert.equal(await table.getByRole('switch', { checked: false }).count(), 4);
  assert.equal(await table.locator('.extension-pane iframe, .archive-dock').count(), 0);
  await snapshot(table, 'catalog-new');
  await toggle(table, 'Инициатива и HP', false).click();
  await toggle(table, 'Заметки', false).click();
  await toggle(table, 'Заметки', true).waitFor();
  await snapshot(table, 'catalog-second');
  await table.locator('#close-extensions').click();
  assert.equal(await table.evaluate(() => localStorage.getItem('campaign-isolation-check')), null);
  const setup = await (await fetch('http://127.0.0.1:5196/api/multiplayer/setup')).json();
  const project = await (await fetch('http://127.0.0.1:5196/api/library/project')).json();
  assert.deepEqual(project.extensions.find(r => r.manifest.id === 'test.notes').grants, ['scene.read']);
  assert.equal(project.extensions.some(r => r.manifest.id === 'org.perspectivevtt.archive'), false);
  const created = await fetch(setup.url + '/api/rooms', { method: 'POST', headers: { Authorization: 'Bearer ' + setup.key, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Mork room', project }) });
  assert.equal(created.status, 201);
  const owner = await created.json();
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge' });
  const player = await browser.newPage();
  player.on('pageerror', error => errors.push(error.message));
  await player.goto(setup.url + '/?room=' + owner.id + '#invite=' + owner.inviteToken);
  await player.locator('#room-player-name').fill('Игрок'); await player.locator('#room-join-submit').click();
  await player.locator('#active-title').filter({ hasText: 'Первая сцена' }).waitFor({ timeout: 45000 });
  await home(table);
  await assert.rejects(fetch(setup.url + '/api/rooms/status'));
  await browser.close(); browser = null;
  table = await create('Импровизация');
  assert.equal(await table.locator('#active-title').textContent(), 'Первая сцена');
  await home(table);
  await menu.screenshot({ path: join(root, 'artifacts', 'perspective-vtt-campaigns.png') });
  await menu.locator('#campaign-new').click();
  await menu.screenshot({ path: join(root, 'artifacts', 'perspective-vtt-campaign-form.png') });
  await menu.locator('#campaign-cancel').click();
  assert.equal(await menu.locator('#campaign-new').evaluate(element => element === document.activeElement), true);
  await exit();
  await launch();
  assert.equal(await menu.locator('.campaign-row').count(), 4);
  table = await open('Граница Ориона');
  await settings(table);
  await toggle(table, 'Архив', true).waitFor();
  await toggle(table, 'Инициатива и HP', false).waitFor();
  await toggle(table, 'Заметки', true).waitFor();
  await snapshot(table, 'catalog-return');
  await table.locator('#close-extensions').click();
  assert.equal(await table.locator('#active-title').textContent(), 'Ангар Lancer');
  assert.equal(await table.evaluate(() => localStorage.getItem('campaign-isolation-check')), 'Lancer');
  await home(table);
  await menu.waitForFunction(() => document.querySelector('.campaign-name')?.textContent === 'Граница Ориона');
  const recent = menu.locator('.campaign-row').first().locator('time.campaign-last-opened');
  const lastOpenedISO = await recent.getAttribute('datetime');
  assert.ok(Number.isFinite(Date.parse(lastOpenedISO)));
  assert.match(await recent.textContent(), /Последнее открытие: \d{2}\.\d{2}\.\d{4}, \d{2}:\d{2}/);
  await exit();
  await launch();
  assert.equal(await menu.locator('.campaign-name').first().textContent(), 'Граница Ориона');
  assert.equal(await menu.locator('.campaign-row').first().locator('time').getAttribute('datetime'), lastOpenedISO);
  await exit();
  const catalog = JSON.parse(await readFile(join(temporary, 'campaigns', 'catalog.json'), 'utf8'));
  assert.equal(catalog.campaigns.length, 4);
  assert.ok(catalog.campaigns.every(record => record.rulesetId === null));
  assert.equal(new Set(catalog.campaigns.map(record => record.roomsPath)).size, 4);
  env.PERSPECTIVEVTT_USER_DATA = join(temporary, 'empty-profile');
  env.PERSPECTIVEVTT_CAMPAIGNS = join(temporary, 'empty-campaigns');
  env.HOLLOWTABLE_ASSETS = join(temporary, 'missing-legacy');
  await launch();
  assert.equal(await menu.locator('.campaign-row').count(), 0);
  assert.equal(await menu.locator('#campaign-empty').isVisible(), true);
  await menu.setViewportSize({ width: 960, height: 720 });
  assert.equal(await menu.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await menu.locator('#campaign-new').click();
  await menu.locator('#campaign-name').fill('Отменённая кампания');
  await menu.keyboard.press('Escape');
  assert.equal(await menu.locator('#campaign-dialog').isVisible(), false);
  assert.equal(await menu.locator('#campaign-new').evaluate(element => element === document.activeElement), true);
  await exit();
  assert.deepEqual(errors, []);
  console.log('Campaign smoke passed: main menu, legacy library, create/edit, optional system labels, scenes and profile isolation, browser player, save before menu, restart.');
  console.log('Test data: ' + temporary);
} finally {
  notes.close();
  await browser?.close();
  if (desktop) await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.isVisible())?.close()).catch(() => {});
}
