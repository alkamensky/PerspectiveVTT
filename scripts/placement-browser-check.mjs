import assert from 'node:assert/strict';

export async function boardPoint(page, x, z) {
  return page.evaluate(({ x, z }) => {
    const B = window.BABYLON;
    const scene = B.EngineStore.Instances.flatMap(engine => engine.scenes).find(scene => scene.getMeshByName('floor'));
    scene.render();
    const engine = scene.getEngine(), canvas = engine.getRenderingCanvas(), rect = canvas.getBoundingClientRect();
    const screen = B.Vector3.Project(new B.Vector3(x, 0, z), B.Matrix.Identity(), scene.getTransformMatrix(), scene.activeCamera.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight()));
    return { x: rect.left + screen.x * rect.width / engine.getRenderWidth(), y: rect.top + screen.y * rect.height / engine.getRenderHeight() };
  }, { x, z });
}

async function roots(page) {
  return page.evaluate(() => {
    const B = window.BABYLON;
    const scene = B.EngineStore.Instances.flatMap(engine => engine.scenes).find(scene => scene.getMeshByName('floor'));
    return scene.transformNodes.filter(node => node.name.startsWith('figure:') && node.isEnabled()).map(node => ({ id: node.name.slice(7), x: node.position.x, y: node.position.y, z: node.position.z }));
  });
}

export async function dragModelFromLibrary(page, expectedCount) {
  const before = await page.evaluate(async () => (await (await import('/src/storage.js')).loadProject()).scenes[0].figures);
  const source = await page.locator('.library-card-art').first().boundingBox();
  const first = await boardPoint(page, -3.1, 1.2), release = await boardPoint(page, 3.2, -2.3);
  await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
  await page.mouse.down();
  await page.mouse.move(source.x + source.width / 2 + 15, source.y + source.height / 2, { steps: 5 });
  await page.mouse.move(12, 460, { steps: 8 });
  await page.mouse.move(first.x, first.y, { steps: 10 });
  await page.mouse.move(first.x + 1, first.y + 1);
  await page.waitForFunction(previousIds => {
    const scene = window.BABYLON.EngineStore.Instances.flatMap(engine => engine.scenes).find(scene => scene.getMeshByName('floor'));
    return scene.transformNodes.some(node => node.name.startsWith('figure:') && node.isEnabled() && !previousIds.includes(node.name.slice(7)));
  }, before.map(figure => figure.id));
  const preview = (await roots(page)).find(root => !before.some(figure => figure.id === root.id));
  assert.equal((await page.evaluate(async () => (await (await import('/src/storage.js')).loadProject()).scenes[0].figures.length)), expectedCount - 1, 'Hover must not save a figure');
  await page.mouse.move(release.x, release.y, { steps: 12 });
  await page.mouse.move(release.x + 1, release.y + 1);
  const following = (await roots(page)).find(root => root.id === preview.id);
  assert.ok(Math.hypot(following.x - preview.x, following.z - preview.z) > 2, 'Preview follows the cursor across the board');
  await page.mouse.up();
  await page.locator('#library-backdrop').waitFor({ state: 'hidden' });
  const expected = await page.evaluate(async () => {
    const { nearestCell } = await import('/src/grids.js');
    const project = await (await import('/src/storage.js')).loadProject();
    const { x, z } = nearestCell(project.scenes[0].config, 3.2, -2.3);
    return { x, z };
  });
  assert.equal(following.x, expected.x); assert.equal(following.z, expected.z);
  return preview.id;
}

export async function checkShelfCancellation(page) {
  await page.locator('#selected-edit').click();
  await page.locator('#selected-dismiss').click();
  if (await page.locator('[data-category=characters]').getAttribute('aria-pressed') !== 'true') await page.locator('[data-category=characters]').click();
  const source = page.getByRole('button', { name: 'Фигурка', exact: true });
  const before = await page.evaluate(async () => (await (await import('/src/storage.js')).loadProject()).scenes[0].figures.map(figure => figure.id));
  const target = await boardPoint(page, -2.2, 2.2);
  async function begin() {
    const rect = await source.boundingBox();
    await page.mouse.move(rect.x + 30, rect.y + 30); await page.mouse.down();
    await page.mouse.move(rect.x + 42, rect.y + 24, { steps: 4 });
    await page.mouse.move(target.x, target.y, { steps: 10 });
    await page.mouse.move(target.x + 1, target.y + 1);
    await page.waitForFunction(ids => {
      const scene = window.BABYLON.EngineStore.Instances.flatMap(engine => engine.scenes).find(scene => scene.getMeshByName('floor'));
      return scene.transformNodes.some(node => node.name.startsWith('figure:') && node.isEnabled() && !ids.includes(node.name.slice(7)));
    }, before);
  }
  await begin();
  await page.screenshot({path:'artifacts/figure-menu/placement-drag.jpg'});
  const outside = await page.locator('#camera-reset').boundingBox();
  await page.mouse.move(outside.x + 10, outside.y + 10, { steps: 10 });
  await page.mouse.move(outside.x + 11, outside.y + 11);
  await page.screenshot({path:'artifacts/figure-menu/placement-away.jpg'});
  assert.equal((await roots(page)).length, before.length, 'Preview hides when cursor leaves surface');
  await page.mouse.up();
  assert.equal((await roots(page)).length, before.length, 'Invalid drop leaves no object');
  await page.screenshot({path:'artifacts/figure-menu/placement-return.jpg'});
  await begin();
  await page.keyboard.press('Escape'); await page.mouse.up();
  assert.equal((await roots(page)).length, before.length, 'Escape removes temporary model');
  assert.equal((await page.evaluate(async () => (await (await import('/src/storage.js')).loadProject()).scenes[0].figures.length)), before.length);
  console.log('Placement browser checks passed: native library/shelf drag, live model, snapping, invalid-drop rejection, Escape cancellation and no pre-drop persistence.');
}
