import assert from 'node:assert/strict';

export async function checkFolder(page) {
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.waitForFunction(() => document.getElementById('save-status').textContent === '● Сохранено локально');
  // Test the real browser handle/IndexedDB APIs in this disposable profile's OPFS.
  // The native picker is the only unautomated step; no user directories are touched.
  const migration = await page.evaluate(async () => {
    const storage = await import('/src/storage.js');
    const project = await storage.loadProject();
    const count = (await storage.listAssets()).length;
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('folder-test', { create: true });
    const result = await storage.connectFolder(project, root);
    const directory = await root.getDirectoryHandle('HOLLOWTABLE');
    const projectFile = await (await directory.getFileHandle('project.json')).getFile();
    const manifestFile = await (await directory.getFileHandle('library.json')).getFile();
    const manifest = JSON.parse(await manifestFile.text());
    const actor = manifest.assets.find(asset => asset.kind === 'figure');
    const saved = await storage.getAsset(actor.id);
    const duplicate = await storage.putAsset(new File([saved.blob], saved.name), actor.kind);
    const rawCount = await new Promise((resolve, reject) => {
      const request = indexedDB.open('three-d-owlbear-assets-v1');
      request.onsuccess = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('files')) { db.close(); resolve(0); return; }
        const query = db.transaction('files').objectStore('files').count();
        query.onsuccess = () => { db.close(); resolve(query.result); };
        query.onerror = () => reject(query.error);
      };
    });
    return {
      before: count, after: (await storage.listAssets()).length,
      duplicateId: duplicate.id, actorId: actor.id, rawCount,
      cleaned: result.browserCleaned,
      scenes: JSON.parse(await projectFile.text()).scenes.length,
    };
  });
  assert.equal(migration.before, migration.after);
  assert.equal(migration.duplicateId, migration.actorId);
  assert.equal(migration.rawCount, 0);
  assert.equal(migration.cleaned, true);
  await page.reload();
  if (await page.locator('#folder-permission-backdrop').isVisible()) await page.locator('#folder-permission-open').click();
  await page.getByText('Первая экспедиция', { exact: true }).first().waitFor();
  assert.match(await page.locator('#library-storage-name').textContent(), /HOLLOWTABLE/);
  await page.locator('#dock-library').click();
  await page.locator('[data-library-category=scenes]').click();
  await page.locator('#library-add').click();
  await page.locator('#new-scene-form [name=name]').fill('Сцена на диске');
  await page.locator('#new-scene-form [type=submit]').click();
  await page.locator('#asset-add-backdrop').waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.getElementById('save-status').textContent === '● Сохранено локально');
  assert.ok(await page.evaluate(async () => (await (await import('/src/storage.js')).loadProject()).scenes.some(scene => scene.name === 'Сцена на диске')));
  await page.reload();
  if (await page.locator('#folder-permission-backdrop').isVisible()) await page.locator('#folder-permission-open').click();
  await page.getByText('Первая экспедиция', { exact: true }).first().waitFor();
  await page.locator('#dock-library').click();
  await page.locator('[data-library-category=scenes]').click();
  await page.getByText('Сцена на диске', { exact: true }).waitFor();
  await Promise.all([page.waitForEvent('load'), page.locator('#library-default-folder').click()]);
  await page.getByText('Первая экспедиция', { exact: true }).first().waitFor();
  assert.equal(await page.evaluate(async () => (await import('/src/storage.js')).storageInfo().mode), 'server');
  assert.equal(await page.evaluate(async () => (await (await import('/src/storage.js')).loadProject()).scenes.some(scene => scene.name === 'Сцена на диске')), false);
  console.log('Folder browser checks passed: real handle writes, migration, byte deduplication, browser cleanup, handle restore, scene persistence.');
}
