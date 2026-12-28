import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = new URL('../', import.meta.url);
const temporary = await mkdtemp(join(tmpdir(), 'hollowtable-extensions-'));
const appURL = 'http://127.0.0.1:5201';
const remoteURL = 'http://localhost:5202';
const manifest = JSON.parse(await readFile(new URL('examples/extensions/initiative/manifest.json', root)));
const gmManifest = { ...manifest, id: 'org.hollowtable.gm-test', name: 'Секреты ГМа', audience: 'gm', entry: '/index.html' };
const files = new Set(['index.html', 'app.js', 'style.css', 'hollowtable.js']);
const remote = createServer(async (req, res) => {
  const path = new URL(req.url, remoteURL).pathname;
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (path.endsWith('manifest.json')) { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(path.includes('/gm/') ? gmManifest : manifest)); return; }
  if (!files.has(path.slice(1))) { res.writeHead(404); res.end(); return; }
  res.setHeader('Content-Type', path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : 'text/html');
  res.end(await readFile(new URL('examples/extensions/initiative/' + path.slice(1), root)));
});
await new Promise(resolve => remote.listen(5202, '127.0.0.1', resolve));
const server = spawn(process.execPath, ['server.mjs'], { cwd: fileURLToPath(root), env: { ...process.env, PORT: '5201', HOLLOWTABLE_ASSETS: temporary }, stdio: 'ignore', windowsHide: true });
let browser;
async function saved(predicate) {
  for (let i = 0; i < 80; i++) { const p = await (await fetch(appURL + '/api/library/project')).json(); if (predicate(p)) return p; await new Promise(resolve => setTimeout(resolve, 70)); }
  throw new Error('Project did not persist expected extension data');
}
try {
  for (let i = 0; i < 40; i++) { try { if ((await fetch(appURL)).ok) break; } catch {} await new Promise(resolve => setTimeout(resolve, 150)); }
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(appURL);
  await page.locator('#active-title').filter({ hasText: 'Первая экспедиция' }).waitFor();
  async function openManager(target = page) {
    if (!await target.locator('#extensions-dropdown').isVisible()) await target.locator('#extensions-toggle').click();
    if (target === page && await page.locator('.extension-pane:visible').count()) {
      await mkdir(new URL('artifacts/', root), { recursive: true });
      await page.screenshot({ path: fileURLToPath(new URL('artifacts/extensions-dropdown.png', root)) });
    }
    await target.locator('#open-extensions').click();
    await target.getByRole('switch', { name: 'Архив' }).waitFor();
    await target.locator('#extensions-list[aria-busy]').waitFor({ state: 'detached' });
  }
  async function openExtension(target = page) {
    await target.locator('#extension-launchers button').first().waitFor({ state: 'attached' });
    if (!await target.locator('#extensions-dropdown').isVisible()) await target.locator('#extensions-toggle').click();
    await target.locator('#extension-launchers button').first().click();
  }
  async function install(url, name) {
    await openManager();
    await page.locator('#extension-source summary').click();
    await page.locator('#extension-url').fill(url);
    await page.locator('#extension-install-form [type=submit]').click();
    await page.getByRole('button', { name: 'Добавить с выбранными разрешениями' }).click();
    await page.getByText('Модуль добавлен.').waitFor();
    await page.getByRole('switch', { name, checked: false }).click();
    await page.getByRole('switch', { name, checked: true }).waitFor();
    await page.locator('#close-extensions').click();
  }
  await install(remoteURL + '/manifest.json', manifest.name);
  await openExtension();
  const frame = page.frames().find(f => f.url() === remoteURL + '/index.html');
  assert.ok(frame);
  await frame.locator('#figures article').first().waitFor();
  assert.equal(await page.locator('.extension-pane iframe').getAttribute('sandbox'), 'allow-scripts');
  const figures = await frame.evaluate(() => HT.scene.getFigures());
  const id = figures[0].id;
  await frame.evaluate(async id => {
    await HT.selection.set(id);
    await HT.scene.updateFigures([{ id, name: 'Из расширения', rotation: 45 }]);
    await HT.storage.set('figure', { hp: 23, initiative: 9 }, id);
    await HT.storage.set('gm', { secret: 'GM only' });
  }, id);
  await page.locator('#selected-name').filter({ hasText: 'Из расширения' }).waitFor({ state: 'attached' });
  await frame.getByText('Из расширения', { exact: true }).waitFor();
  // The initiative example clears its old selection ring. Exercise the SDK
  // overlay explicitly, alongside a locally installed module.
  await openManager();
  await page.getByRole('switch', { name: 'Архив' }).click();
  await page.locator('#close-extensions').click();
  await page.locator('.archive-dock [aria-label="Архив"]').click();
  await page.locator('.archive-window .empty').waitFor();
  await page.keyboard.press('Escape');
  await frame.evaluate(figureId => HT.overlays.set([{ id: 'turn', shape: 'ring', figureId, radius: .8, color: '#55aaff', opacity: .7 }]), id);
  await page.waitForFunction(() => window.BABYLON.EngineStore.Instances.flatMap(e => e.scenes).some(s => s.getMeshByName('extension:org.hollowtable.initiative:turn')));
  await frame.evaluate(() => HT.overlays.clear());
  const pane = page.locator('.extension-pane'); const beforeMove = await pane.boundingBox();
  await page.mouse.move(beforeMove.x + 70, beforeMove.y + 20); await page.mouse.down();
  await page.mouse.move(beforeMove.x + 250, beforeMove.y + 60, { steps: 8 }); await page.mouse.up();
  assert.ok((await pane.boundingBox()).x > beforeMove.x + 100);
  await mkdir(new URL('artifacts/', root), { recursive: true });
  await page.screenshot({ path: fileURLToPath(new URL('artifacts/extension-initiative.png', root)) });
  await page.locator('#extension-actions button').click();
  await page.waitForFunction(id => {
    const scenes = window.BABYLON.EngineStore.Instances.flatMap(e => e.scenes);
    return scenes.some(s => Math.abs((s.getTransformNodeByName(`figure:${id}`)?.rotation.y || 0) - Math.PI / 3) < .001);
  }, id);
  await page.locator('.extension-pane-head button').click();
  await page.locator('#selected-edit').click();
  await page.locator('#figure-precision summary').click();
  await page.locator('#object-name').fill('Из интерфейса');
  await page.locator('#object-name').dispatchEvent('change');
  await page.locator('#close-properties').click();
  await openExtension();
  await frame.getByText('Из интерфейса', { exact: true }).waitFor();
  const denied = await frame.evaluate(async () => { try { await HT.scene.update({ name: 'Denied' }); return false; } catch (e) { return e.message.includes('Нет разрешения'); } });
  assert.equal(denied, true);
  await saved(p => p.extensions?.length === 2 && p.scenes[0].figures[0].extensionData?.['org.hollowtable.initiative']?.hp === 23 && p.scenes[0].figures[0].rotation === 60);
  await page.reload();
  await page.waitForFunction(() => !!document.getElementById('open-extensions').onclick);
  await openExtension();
  const restored = page.frames().find(f => f.url() === remoteURL + '/index.html');
  await restored.locator('#figures article').first().waitFor();
  assert.equal((await restored.evaluate(id => HT.storage.get('figure', id), id)).hp, 23);
  await page.locator('.extension-pane-head button').click();
  await install(remoteURL + '/gm/manifest.json', gmManifest.name);
  await saved(p => p.extensions?.length === 3);
  await openManager();
  await mkdir(new URL('artifacts/', root), { recursive: true });
  await page.screenshot({ path: fileURLToPath(new URL('artifacts/extensions-manager.png', root)) });
  await page.getByRole('switch', { name: 'Инициатива и HP', checked: true }).click();
  assert.equal(await page.locator('.extension-pane iframe').count(), 1);
  await page.getByRole('switch', { name: 'Инициатива и HP', checked: false }).click();
  assert.equal(await page.locator('.extension-pane iframe').count(), 2);
  await page.locator('#close-extensions').click();
  await saved(p => p.extensions?.every(r => r.enabled));

  // Same persisted project, but identity supplied by the host as a player.
  const player = await browser.newPage();
  await player.route('**/src/app.js', route => route.fulfill({ contentType: 'text/javascript', body: "import { startApplication } from './application.js'; await startApplication({session:{role:'player',playerId:'p1'}});" }));
  await player.goto(appURL);
  await player.waitForFunction(() => !!document.getElementById('open-extensions').onclick);
  assert.equal(await player.locator('#extension-launchers button').count(), 2);
  assert.equal(await player.locator('.extension-pane iframe').count(), 1);
  await openExtension(player);
  const playerFrame = player.frames().find(f => f.url() === remoteURL + '/index.html');
  await playerFrame.locator('#figures article').first().waitFor();
  const playerChanges = await playerFrame.evaluate(async id => {
    return HT.scene.updateFigures([{ id, name: 'Перемещено игроком', position: { x: 2, y: 0, z: 3 } }]);
  }, id);
  assert.equal(playerChanges[0].name, 'Перемещено игроком');
  assert.equal(playerChanges[0].position.x, 2.5);
  assert.equal(await playerFrame.evaluate(async id => { try { await HT.scene.updateFigures([{ id, visible: false }]); return false; } catch { return true; } }, id), true);
  assert.equal(await playerFrame.evaluate(async () => { try { await HT.storage.get('gm'); return false; } catch { return true; } }), true);
  assert.equal(await playerFrame.evaluate(async () => { try { return !!parent.document.body; } catch { return false; } }), false);
  assert.equal(await playerFrame.evaluate(async () => { try { return (await fetch('http://127.0.0.1:5201/api/library/project')).ok; } catch { return false; } }), false);
  assert.equal(await player.locator('#open-extensions').isVisible(), false);
  await player.locator('#open-extensions').evaluate(button => button.click());
  assert.equal(await player.locator('#extensions-backdrop').isVisible(), false);
  assert.equal(await player.locator('#extension-install-form').isVisible(), false);
  assert.deepEqual(errors, []);
  console.log('Extension browser checks passed: cross-origin manifest/SDK, isolated iframe, scene/view events, actions, persistence, disable/re-enable, GM-only audience, shared visible figures and protected GM capabilities.');
} finally {
  await browser?.close();
  await new Promise(resolve => remote.close(resolve));
  if (server.exitCode === null) { const stopped = once(server, 'exit'); server.kill(); await stopped; }
  if (!resolve(temporary).startsWith(resolve(tmpdir()) + sep)) throw new Error('Unexpected test directory');
  await rm(temporary, { recursive: true, force: true });
}
