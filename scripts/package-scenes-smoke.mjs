// Build the two examples in examples/scene-kit before running.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron, chromium } from 'playwright';
import { makeScene } from '../src/core/project.js';
import { unzipSync, zipSync } from '../node_modules/three/examples/jsm/libs/fflate.module.js';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
const out = join(root, 'artifacts', 'package-scenes');
await mkdir(out, { recursive: true });
const dir = await mkdtemp(join(out, 'fixture-'));
const env = { ...process.env, PORT: '5196', ROOM_PORT: '0', ROOM_HOST: '127.0.0.1',
  PERSPECTIVEVTT_USER_DATA: join(dir, 'profile'), PERSPECTIVEVTT_CAMPAIGNS: join(dir, 'campaigns'),
  HOLLOWTABLE_ASSETS: join(dir, 'assets'), HOLLOWTABLE_ROOMS: join(dir, 'rooms'), HOLLOWTABLE_EXTERNAL_CHECK: '0' };
delete env.ELECTRON_RUN_AS_NODE;
await mkdir(env.HOLLOWTABLE_ASSETS);
const table = makeScene('Старая гавань');
await writeFile(join(env.HOLLOWTABLE_ASSETS, 'project.json'), JSON.stringify({ version: 1, activeId: table.id, scenes: [table] }));
const exe = process.env.DESKTOP_EXECUTABLE;
const built = join(root, 'examples', 'scene-kit', 'dist');
const desktop = await _electron.launch({ executablePath: exe || join(root, 'node_modules/electron/dist/electron.exe'), args: exe ? [] : [root], env });
let browser, gm, guest;
const errors = [];
const stage = page => page.frameLocator('#package-stage iframe');
const card = name => gm.locator('.library-asset-card').filter({ hasText: name });
const open = name => card(name).locator('.library-use').click();
const shot = async (page, name) => {
  await page.mouse.move(2, 2);
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(out, name + '.jpg'), quality: 90, mask: [page.locator('#library-storage-name:visible')], maskColor: '#222332' });
};
const waitCount = (page, n) => stage(page).locator('#count').filter({ hasText: n + ' / 3' }).waitFor({ timeout: 15000 });
const archive = process.argv.includes('--archive');
async function setArchive(enabled) {
  await gm.locator('#extensions-toggle').click();
  await gm.locator('#open-extensions').click();
  await gm.getByRole('switch', { name: 'Архив', checked: !enabled }).click();
  await gm.getByRole('switch', { name: 'Архив', checked: enabled }).waitFor();
  await gm.locator('#close-extensions').click();
  await gm.locator('.archive-folder').waitFor({ state: enabled ? 'visible' : 'detached' });
}
async function snapshot(page, name, shortcut) {
  const modal = page.locator('.archive-window[open]');
  const frame = page.locator('.archive-window[open][data-mode=select] canvas');
  await shot(page, name + '-1-game');
  if (shortcut) {
    await stage(page).locator('canvas').click({ position: { x: 175, y: 210 } });
    await page.keyboard.press('Control+Shift+s');
  } else await page.locator('.archive-dock [aria-label="Снимок поля"]').click();
  await frame.waitFor();
  await shot(page, name + '-2-select');
  // The examples have turquoise water. The inactive board and discarded
  // WebGL buffers must both fail this test.
  const water = () => frame.evaluate(canvas => {
    const ctx = canvas.getContext('2d');
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 1] > data[i] + 35 && data[i + 2] > data[i] + 35 && data[i + 1] > 64 && data[i + 3] === 255) count++;
    }
    return count * 4 / data.length;
  });
  assert.ok(await water() > .15, name + ' should show the islands');
  const title = await stage(page).locator('h1').boundingBox();
  assert.ok(await frame.evaluate((canvas, { x, y, width, height }) => {
    const data = canvas.getContext('2d').getImageData(x, y, width, height).data;
    let letters = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] > 245 && data[i + 1] > 225 && data[i + 2] > 195) letters++;
    }
    return letters > 250;
  }, title), name + ' should include the game title');
  await page.mouse.move(160, 180); await page.mouse.down();
  await page.mouse.move(1120, 675, { steps: 4 }); await page.mouse.up();
  await modal.locator('.title').fill('Маяки');
  await page.mouse.move(530, 380); await page.mouse.down();
  await page.mouse.move(650, 310, { steps: 6 }); await page.mouse.up();
  await shot(page, name + '-3-edit');
  await modal.locator('.save').click();
  await modal.locator('.workbench img').evaluate(img => img.decode());
  assert.equal(await modal.locator('.details strong').textContent(), 'Маяки');
  await shot(page, name + '-4-saved');
  await modal.locator('.new').click();
  await frame.waitFor();
  assert.ok(await water() > .15, name + ' from gallery');
  await page.keyboard.press('Escape');
  await modal.waitFor({ state: 'hidden' });
  assert.ok(await page.locator('#package-stage iframe').evaluate(node => document.activeElement === node));
}
async function importZip(mode) {
  const file = join(built, mode + '.zip');
  if (mode === '2d') await gm.locator('#asset-batch-input').setInputFiles(file);
  else {
    const dataTransfer = await gm.evaluateHandle(base64 => {
      const dt = new DataTransfer();
      dt.items.add(new File([Uint8Array.from(atob(base64), c => c.charCodeAt(0))], '3d.zip', { type: 'application/zip' }));
      return dt;
    }, (await readFile(file)).toString('base64'));
    await gm.locator('#library-backdrop').dispatchEvent('drop', { dataTransfer });
    await dataTransfer.dispose();
  }
  await gm.locator('#package-title').filter({ hasText: mode.toUpperCase() + ' · SDK 1' }).waitFor({ timeout: 7000 });
  await shot(gm, mode === '2d' ? '03-ready' : '07-ready');
  await gm.locator('#new-scene-form [type=submit]').click();
  await gm.locator('#library-backdrop').waitFor();
}
try {
  const menu = await desktop.firstWindow();
  const next = desktop.waitForEvent('window');
  await menu.locator('.campaign-open').first().click();
  gm = await next;
  await gm.locator('#active-title').filter({ hasText: table.name }).waitFor();
  await gm.locator('#toast.show').waitFor({ state: 'hidden' });
  await gm.setViewportSize({ width: 1280, height: 800 });
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge' });
  guest = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  for (const page of [gm, guest]) {
    page.on('pageerror', e => errors.push(e.message));
    page.setDefaultTimeout(12000);
  }
  await gm.locator('#dock-library').click();
  await gm.locator('[data-library-category=scenes]').click();
  await gm.locator('#library-add').click();
  await gm.locator('#new-scene-form [name=perspective]').selectOption('package');
  await shot(gm, '01-add');
  const kitURL = await gm.locator('.package-kit').evaluate(a => a.href);
  const kit = unzipSync(new Uint8Array(await (await fetch(kitURL)).arrayBuffer()));
  assert.ok(kit['package.json'] && kit['3d/scene.json'] && kit['2d/main.js']);
  await gm.locator('#asset-batch-input').setInputFiles({ name: 'broken.zip', mimeType: 'application/zip', buffer: Buffer.from('broken') });
  await gm.locator('#package-info.package-error').waitFor();
  assert.ok(await gm.locator('#new-scene-form [type=submit]').isDisabled());
  await shot(gm, '02-invalid');
  await importZip('2d');
  assert.equal(await gm.locator('#package-stage iframe').count(), 0);
  await shot(gm, '04-library');
  await open('Северная бухта');
  await waitCount(gm, 0);
  assert.equal(await gm.locator('#package-stage iframe').getAttribute('sandbox'), 'allow-scripts');
  assert.ok(await stage(gm).locator('canvas').evaluate(() => {
    try { return !parent.document; } catch { return true; }
  }));
  await shot(gm, '05-local');
  if (archive) { await setArchive(true); await snapshot(gm, 'archive-2d-desktop', false); }
  await stage(gm).locator('.lamp').first().click();
  await waitCount(gm, 1);
  await gm.locator('#open-network').click(); await gm.locator('#network-create').click();
  await gm.locator('#network-connected').waitFor();
  const credentials = await gm.evaluate(() => JSON.parse(sessionStorage.getItem('hollowtable-room-session-v1')));
  await gm.locator('#close-network').click();
  await guest.goto(credentials.base + '/?room=' + credentials.id + '#invite=' + credentials.inviteToken);
  await guest.locator('#room-player-name').fill('Штурман'); await guest.locator('#room-join-submit').click();
  await waitCount(guest, 1);
  assert.ok(await stage(guest).locator('#reset').isHidden());
  await stage(guest).locator('.lamp').nth(1).click();
  await waitCount(gm, 2); await waitCount(guest, 2);
  await shot(guest, '06-shared');
  if (archive) await snapshot(guest, 'archive-2d-player', true);
  await gm.locator('#package-library').click();
  await importZip('3d');
  await open('Острова рассвета');
  await waitCount(guest, 0); await waitCount(gm, 0);
  assert.ok(await stage(guest).locator('canvas').evaluate(canvas => !!canvas.getContext('webgl2')));
  await shot(guest, '08-three');
  if (archive) {
    await snapshot(guest, 'archive-3d-player', true);
    await snapshot(gm, 'archive-3d-desktop', true);
    await setArchive(false);
    await guest.locator('.archive-folder').waitFor({ state: 'detached' });
    await stage(guest).locator('canvas').click({ position: { x: 175, y: 210 } });
    await guest.keyboard.press('Control+Shift+s');
    assert.equal(await guest.locator('.archive-window').count(), 0);
  }
  for (let i = 0; i < 3; i++) {
    await stage(i === 1 ? gm : guest).locator('.lamp').nth(i).click({ force: true });
    await waitCount(guest, i + 1);
  }
  await waitCount(gm, 3);
  await shot(gm, '09-win');
  await guest.reload(); await waitCount(guest, 3);
  await shot(guest, '10-rejoin');
  await gm.locator('#package-library').click();
  await open('Северная бухта'); await waitCount(guest, 2);
  await shot(guest, '12-before');
  await gm.locator('#package-library').click();
  await card('Северная бухта').locator('.library-edit').click();
  const updated = unzipSync(await readFile(join(built, '2d.zip')));
  updated['scene.js'] = Buffer.concat([updated['scene.js'], Buffer.from('\n;document.querySelector("h1").textContent += " · Зима"')]);
  await gm.locator('#asset-batch-input').setInputFiles({ name: 'winter.zip', mimeType: 'application/zip', buffer: Buffer.from(zipSync(updated)) });
  await gm.locator('#package-info').filter({ hasText: 'заменит' }).waitFor();
  await shot(gm, '13-update');
  await gm.locator('#edit-scene-form [type=submit]').click();
  await stage(guest).locator('h1').filter({ hasText: 'Зима' }).waitFor();
  await waitCount(guest, 2);
  await shot(guest, '14-after');
  assert.equal(await gm.locator('.library-asset-card').count(), 3);
  await open(table.name);
  await guest.locator('#app[data-perspective="3d"]').waitFor();
  await guest.locator('#package-stage iframe').waitFor({ state: 'detached' });
  assert.equal(await guest.locator('#package-stage iframe').count(), 0);
  await shot(guest, '11-table');
  const saved = await (await fetch(new URL('/api/library/project', gm.url()))).json();
  assert.deepEqual(saved.scenes.find(s => s.name === 'Острова рассвета').gameState.lights, [true, true, true]);
  assert.deepEqual(errors, []);
  console.log('Passed starter, invalid ZIP, picker, drop, Canvas, WebGL, room messages, persistence, reconnect, update, tabletop return.', out);
} catch (error) {
  for (const [label, page] of [['gm', gm], ['guest', guest]]) if (page && !page.isClosed()) {
    console.error(label, errors, await page.locator('#package-info,#package-status,#toast,#fatal-error').allTextContents());
    if (!await page.locator('#network-backdrop:visible,#room-join-backdrop:visible').count()) await shot(page, 'failure-' + label);
  }
  throw error;
} finally {
  await browser?.close();
  await desktop.close();
}
