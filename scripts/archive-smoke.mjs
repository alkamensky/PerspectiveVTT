import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLocalServer } from '../server/local.mjs';
import { makeScene, DEFAULT_CONFIG } from '../src/core/project.js';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
const output = join(root, 'artifacts', 'archive');
await mkdir(output, { recursive: true });
const temp = await mkdtemp(join(output, 'smoke-'));
const assets = join(temp, 'assets');
await mkdir(assets);
const scene = makeScene('Разведка', { ...DEFAULT_CONFIG, cols: 19, rows: 14 }, true);
await writeFile(join(assets, 'project.json'), JSON.stringify({ version: 1, activeId: scene.id, scenes: [scene] }));
const server = await createLocalServer({
  root: process.env.ARCHIVE_GAME ? join(root, 'game', 'resources', 'app') : root,
  env: { HOLLOWTABLE_ASSETS: assets, HOLLOWTABLE_ROOMS: join(temp, 'rooms'), PORT: '0',
    ROOM_PORT: '0', ROOM_HOST: '127.0.0.1', HOLLOWTABLE_EXTERNAL_CHECK: '0' },
});
const viewport = { width: 1200, height: 760 };
const channel = process.env.PLAYWRIGHT_CHANNEL || 'msedge';
const errors = [];
let gm, player, page;
const snap = async name => {
  await page.screenshot({ path: join(output, name + '.png') });
};
const shot = '.archive-dock [aria-label="Снимок поля"]', folder = '.archive-dock [aria-label="Архив"]';
const modal = '.archive-window[open]';
const click = selector => page.locator(selector).click({ timeout: 10000 });
const wait = selector => page.locator(selector).waitFor({ timeout: 45000 });
async function launch(name) {
  const context = await chromium.launchPersistentContext(join(temp, name), { channel, headless: true, viewport, acceptDownloads: true });
  const tab = context.pages()[0];
  tab.on('pageerror', error => errors.push(error.message));
  return context;
}
async function manager() {
  if (!await page.locator('#extensions-dropdown').isVisible()) await click('#extensions-toggle');
  await click('#open-extensions');
  await page.getByRole('switch', { name: 'Инициатива и HP' }).waitFor();
}
async function joinRoom() {
  player = await launch('player'); page = player.pages()[0];
  const setup = await (await fetch(server.url + '/api/multiplayer/setup')).json();
  const project = await (await fetch(server.url + '/api/library/project')).json();
  assert.equal(project.extensions[0].enabled, true);
  const response = await fetch(setup.url + '/api/rooms', { method: 'POST',
    headers: { Authorization: 'Bearer ' + setup.key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Проверка', project }) });
  assert.equal(response.status, 201);
  const room = await response.json();
  const invite = setup.url + '/?room=' + room.id + '#invite=' + room.inviteToken;
  await page.goto(invite);
  await page.fill('#room-player-name', 'Разведчик');
  await click('#room-join-submit');
  await wait(folder);
  await page.waitForFunction(() => window.BABYLON?.EngineStore.LastCreatedScene?.getMeshByName('floor'));
  await page.waitForFunction(() => getComputedStyle(document.getElementById('toast')).opacity === '0' && !document.getElementById('toast').classList.contains('show'));
  return invite;
}
async function drag(points, finish = true) {
  const [first, ...rest] = points;
  await page.mouse.move(...first); await page.mouse.down();
  for (const point of rest) await page.mouse.move(...point, { steps: 5 });
  if (finish) await page.mouse.up();
}
async function inkPixels(element) {
  return element.evaluate(async source => {
    let canvas = source;
    if (source instanceof HTMLImageElement) {
      await source.decode();
      canvas = document.createElement('canvas');
      canvas.width = source.naturalWidth; canvas.height = source.naturalHeight;
      canvas.getContext('2d').drawImage(source, 0, 0);
    }
    const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] > 245 && data[i + 1] < 105 && data[i + 2] < 100) count++;
    }
    return count;
  });
}
try {
  gm = await launch('gm'); page = gm.pages()[0];
  await page.goto(server.url);
  await page.waitForFunction(() => !!document.getElementById('open-extensions').onclick);
  await page.waitForFunction(() => !document.querySelector('#toast').classList.contains('show'));
  assert.equal(await page.locator(folder).count(), 0);
  await click('#extensions-toggle');
  await wait('#extensions-dropdown #open-extensions');
  assert.equal(await page.locator('#extension-launchers button').count(), 0);
  await snap('00-empty');
  await manager();
  assert.equal(await page.getByRole('switch', { checked: false }).count(), 2);
  await snap('01-install');
  const saved = page.waitForResponse(response => response.url().endsWith('/api/library/project') &&
    response.request().method() === 'PUT' && response.request().postDataJSON().extensions?.length === 1);
  await page.getByRole('switch', { name: 'Архив' }).click();
  await page.getByRole('switch', { name: 'Архив', checked: true }).waitFor();
  await snap('01-enabled');
  await click('#close-extensions'); await wait(folder);
  assert.ok((await saved).ok());
  assert.equal((await (await fetch(server.url + '/api/library/project')).json()).extensions?.length, 1);
  await page.reload();
  await wait(folder);
  await joinRoom();
  await snap('02-player');
  const folderButton = page.locator(folder);
  const folderBounds = await folderButton.boundingBox();
  assert.ok(folderBounds.width >= 40 && folderBounds.width <= 52, 'Archive fits the HUD controls');
  assert.ok(folderBounds.x > viewport.width - 110 && folderBounds.y > viewport.height - 110);
  await folderButton.hover();
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.archive-cover')).transform !== 'none');
  await folderButton.evaluate(button => Promise.all(button.getAnimations({ subtree: true }).map(animation => animation.finished)));
  await snap('02-hover');
  await click(folder); await wait('.archive-window .empty');
  const gallery = await page.locator(modal).elementHandle();
  await snap('02-gallery');
  await page.keyboard.press('Control+Shift+s');
  await wait('[data-mode=select] canvas');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#open-extensions').isVisible(), false);
  await click('#extensions-toggle');
  await snap('02-menu');
  await page.locator('#extension-launchers [aria-label="Архив"]').click();
  await wait('.archive-window .empty');
  assert.ok(await gallery.evaluate(node => node === document.querySelector('.archive-window[open]')));
  assert.equal(await page.locator('#extensions-dropdown').isVisible(), false);
  await snap('02-menu-gallery');
  await page.keyboard.press('Escape');
  await click(shot);
  await wait('[data-mode=select] canvas');
  await snap('02-start');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator(modal).count(), 0);
  await page.keyboard.press('Control+Shift+s');
  await wait('[data-mode=select] canvas');
  await drag([[920, 590], [280, 170]], false);
  await snap('03-select'); await page.mouse.up();
  const paper = page.locator('[data-mode=edit] canvas');
  await paper.waitFor({ timeout: 5000 });
  assert.deepEqual(await paper.evaluate(c => [c.width, c.height]), [640, 420]);
  const original = await inkPixels(paper);
  await page.fill('.archive-window .title', 'Маршрут к разведчику');
  const box = await paper.boundingBox();
  const trace = points => drag(points.map(([x, y]) => [box.x + x * box.width, box.y + y * box.height]));
  await trace([[.15,.68],[.24,.61],[.34,.64],[.41,.57],[.44,.47]]);
  await trace([[.40,.50],[.44,.47],[.46,.52]]);
  const marked = await inkPixels(paper);
  assert.ok(marked > original + 500);
  await click('.archive-window .undo'); assert.ok(await inkPixels(paper) < marked - 50);
  await click('.archive-window .redo');
  const redone = await inkPixels(paper);
  assert.ok(Math.abs(redone - marked) < marked * .05);
  await snap('04-pen');
  await click('.archive-window .save');
  await wait('.archive-window nav button[aria-current]');
  await page.locator('.archive-window .workbench img').evaluate(img => img.decode());
  await snap('05-saved');
  const download = page.waitForEvent('download');
  await click('.archive-window .export');
  const file = join(temp, 'backup.pvttarchive');
  await (await download).saveAs(file);
  await player.close(); player = null;
  const invite = await joinRoom(); // New browser process, invitation, participant and room.
  await click(folder); await wait('.archive-window nav button');
  assert.equal(await page.locator('.archive-window .details strong').textContent(), 'Маршрут к разведчику');
  const restored = await inkPixels(page.locator('.archive-window .workbench img'));
  assert.equal(restored, redone, 'The same ink must survive a new room and browser restart');
  await snap('06-reopened');
  // Another profile connects to the same room while the first shot still exists.
  const other = await gm.newPage();
  other.on('pageerror', error => errors.push(error.message));
  await other.goto(invite);
  await other.fill('#room-player-name', 'Связной');
  await other.locator('#room-join-submit').click();
  await other.locator(folder).click();
  await other.locator('.archive-window .empty').waitFor();
  await other.screenshot({ path: join(output, '07-isolated.png') });
  await other.close();
  await click('.archive-window .remove'); await click('.archive-window .keep');
  assert.equal(await page.locator('.archive-window nav button').count(), 1);
  await click('.archive-window .remove'); await click('.archive-window .remove');
  await wait('.archive-window .empty');
  await player.close(); player = null;

  page = gm.pages()[0];
  await click(folder);
  await wait('.archive-window .empty');
  const upload = page.locator('.archive-window input[type=file]');
  await upload.setInputFiles({ name: 'bad.pvttarchive', mimeType: 'application/octet-stream', buffer: Buffer.from('bad') });
  await wait('.archive-window .error');
  await snap('07-invalid');
  await upload.setInputFiles(file);
  await wait('.archive-window nav button');
  await upload.setInputFiles(file);
  await page.getByText('Новых снимков нет.', { exact: false }).waitFor();
  assert.equal(await page.locator('.archive-window nav button').count(), 1);
  await snap('08-imported');
  await page.keyboard.press('Escape');
  await manager();
  await page.getByRole('switch', { name: 'Архив', checked: true }).click();
  assert.equal(await page.locator(folder).count(), 0);
  await click('#close-extensions');
  await snap('09-disabled');
  await page.keyboard.press('Control+Shift+s');
  assert.equal(await page.locator('.archive-window').count(), 0);
  await manager(); await page.getByRole('switch', { name: 'Архив', checked: false }).click();
  await click('#close-extensions'); await click(folder); await wait('.archive-window nav button');
  await page.setViewportSize({ width: 680, height: 540 });
  await snap('09-compact');
  await page.keyboard.press('Escape');
  assert.ok(await page.locator(folder).evaluate(node => {
    const box = node.getBoundingClientRect(), rail = document.querySelector('.tool-rail').getBoundingClientRect();
    return box.bottom <= innerHeight && box.right <= innerWidth && box.top >= rail.bottom &&
      document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.closest('.archive-folder') === node;
  }));
  await snap('09-compact-board');
  await click(shot); await drag([[200,150],[320,220]]);
  await wait('.archive-window .reselect');
  const compactPaper = page.locator('[data-mode=edit] canvas');
  assert.ok((await compactPaper.boundingBox()).width > 120);
  await click('.archive-window .reselect');
  await drag([[80,80],[595,470]]);
  await wait('.archive-window .save');
  await page.getByRole('button', { name: 'Мятный' }).click();
  await page.getByRole('slider', { name: 'Толщина ручки' }).press('ArrowRight');
  const small = await compactPaper.boundingBox();
  await drag([[small.x + 40, small.y + 40], [small.x + 85, small.y + 90]]);
  await page.keyboard.press('Control+z');
  assert.ok(await page.locator('.archive-window .redo').isEnabled());
  await page.keyboard.press('Control+y');
  await snap('10-compact-edit');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator(modal).count(), 0);
  const project = await (await fetch(server.url + '/api/library/project')).json();
  assert.ok(!JSON.stringify(project).includes('Маршрут к разведчику'));
  assert.deepEqual(errors, []);
  console.log('Archive smoke passed. Screenshots in ' + output);
} catch (error) {
  if (page && !page.isClosed()) await snap('failed').catch(() => {});
  console.error(errors); throw error;
} finally {
  await player?.close(); await gm?.close(); await server.close();
}
