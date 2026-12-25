import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';

async function checkRotation(page, id, degrees) {
  return page.evaluate(({ id, degrees }) => {
    const scene = window.BABYLON.EngineStore.Instances.flatMap(engine => engine.scenes).find(s => s.getMeshByName('base:' + id));
    const base = scene.getMeshByName('base:' + id);
    const model = scene.getTransformNodeByName('miniature:' + id);
    if (Math.abs(model.rotation.y - degrees * Math.PI / 180) > 1e-6) throw new Error('Wrong model angle');
    return { mesh: base.uniqueId, matrix: Array.from(base.computeWorldMatrix(true).m) };
  }, { id, degrees });
}

export async function checkBases(page, screenshotPath) {
  const project = await page.evaluate(async () => (await import('/src/storage.js')).loadProject());
  const original = project.scenes[0].figures[0];
  const point = await page.evaluate(id => {
    const B = window.BABYLON;
    const scene = B.EngineStore.Instances.flatMap(engine => engine.scenes).find(scene => scene.getMeshByName('floor'));
    scene.render();
    const mesh = scene.meshes.find(mesh => mesh.metadata?.figureId === id && mesh.name.startsWith('body-'));
    const engine = scene.getEngine(), rect = engine.getRenderingCanvas().getBoundingClientRect();
    const screen = B.Vector3.Project(mesh.getBoundingInfo().boundingSphere.centerWorld, B.Matrix.Identity(), scene.getTransformMatrix(), scene.activeCamera.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight()));
    return { x: rect.left + screen.x * rect.width / engine.getRenderWidth(), y: rect.top + screen.y * rect.height / engine.getRenderHeight() };
  }, original.id);
  await page.mouse.click(point.x, point.y);
  await page.locator('#selected-edit').click();
  await page.locator('#object-base-enabled').check();
  await page.waitForFunction(id => window.BABYLON.EngineStore.Instances.flatMap(engine => engine.scenes).some(scene => scene.getMeshByName('base:' + id)), original.id);
  await page.locator('#object-base-editor').click();
  await page.locator('#base-editor-backdrop').waitFor();
  await page.locator('#base-shape').selectOption('custom');
  await page.locator('#base-grid-type').selectOption('hex');
  await page.getByRole('button', { name: 'Клетка 1, 0', exact: true }).click();
  assert.equal(await page.locator('.base-centre-marker').getAttribute('x'), '0.5');
  await page.waitForFunction(() => {
    const scene = window.BABYLON.EngineStore.Instances.flatMap(engine => engine.scenes).find(scene => scene.getEngine().getRenderingCanvas()?.id === 'base-preview-canvas');
    const mesh = scene?.getMeshByName('base:base-editor-miniature');
    if (!mesh) return false;
    mesh.computeWorldMatrix(true);
    return Math.abs(mesh.getBoundingInfo().boundingBox.centerWorld.x) < 1e-5;
  });
  await page.getByRole('button', { name: 'Клетка 0, 1', exact: true }).click();
  await page.locator('#base-thickness').fill('.24'); await page.locator('#base-thickness').press('Tab');
  await page.waitForFunction(() => window.BABYLON.EngineStore.Instances.some(engine => engine.getRenderingCanvas()?.id === 'base-preview-canvas' && engine.scenes.some(scene => scene.getMeshByName('base:base-editor-miniature'))));
  const preview = 'base-editor-miniature';
  const angle = page.locator('#base-model-rotation');
  const shot = name => page.screenshot({ path: join(dirname(screenshotPath), name + '.png') });
  const surface = await checkRotation(page, preview, 0);
  await shot('base-before');
  await angle.fill('90');
  assert.deepEqual(await checkRotation(page, preview, 90), surface);
  await page.screenshot({ path: screenshotPath });
  await page.locator('#base-texture-input').setInputFiles({ name: 'base-finish.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aY/8AAAAASUVORK5CYII=', 'base64') });
  await page.getByText('Своя текстура', { exact: true }).waitFor();
  await page.locator('#base-editor-apply').click();
  await page.locator('#base-editor-backdrop').waitFor({ state: 'hidden' });
  await page.waitForFunction(id => {
    const scene = window.BABYLON.EngineStore.Instances.flatMap(engine => engine.scenes).find(scene => scene.getMeshByName('floor'));
    const material = scene.getMeshByName('base:' + id)?.material;
    return material?.diffuseTexture?.name.startsWith('blob:') && material.diffuseTexture.isReady();
  }, original.id);
  await checkRotation(page, original.id, 90);
  await shot('base-applied');
  await page.locator('#object-base-editor').click();
  assert.equal(await angle.inputValue(), '90');
  await page.locator('#base-reset-rotation').click();
  assert.equal(await angle.inputValue(), '0');
  await page.locator('#base-thickness').fill('.5'); await page.locator('#base-thickness').press('Tab');
  await page.locator('#base-editor-cancel').click();
  await checkRotation(page, original.id, 90);
  await page.locator('#object-base-enabled').uncheck();
  assert.equal(await page.evaluate(id => window.BABYLON.EngineStore.Instances.flatMap(engine => engine.scenes).some(scene => scene.getMeshByName('base:' + id)), original.id), false);
  await page.locator('#object-base-enabled').check();
  await page.locator('#duplicate-item').click();
  await page.waitForFunction(() => document.getElementById('selected-name').textContent.includes('(копия)'));
  await page.locator('#delete-item').click();
  await page.waitForFunction(() => document.getElementById('save-status').textContent === '● Сохранено локально');
  const saved = await page.evaluate(async () => (await import('/src/storage.js')).loadProject());
  const base = saved.scenes[0].figures.find(figure => figure.id === original.id).base;
  assert.equal(base.grid, 'hex'); assert.equal(base.cells.length, 3); assert.equal(base.height, .24); assert.ok(base.textureId);
  assert.equal(saved.scenes[0].figures.length, project.scenes[0].figures.length);
  assert.equal(base.modelRotation, 90);
  await page.reload();
  await page.waitForFunction(id => window.BABYLON?.EngineStore.Instances.flatMap(engine => engine.scenes).some(s => s.getMeshByName('base:' + id)), original.id);
  await checkRotation(page, original.id, 90);
  await shot('base-restored');
  const restored = await page.evaluate(async id => (await (await import('/src/storage.js')).loadProject()).scenes[0].figures.find(figure => figure.id === id).base, original.id);
  assert.deepEqual(restored, base);
  console.log('Base browser checks passed: enable, live 3D editor, connected hex shape, custom texture, duplicate/delete and reload persistence.');
}
