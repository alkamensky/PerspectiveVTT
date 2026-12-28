import assert from 'node:assert/strict';
import { boardPoint } from './placement-browser-check.mjs';

export async function checkCamera(page) {
  const pose = () => page.evaluate(() => {
    const camera = window.BABYLON.EngineStore.LastCreatedScene.activeCamera;
    return { position: camera.position.asArray(), rotation: camera.rotation.asArray() };
  });
  const distance = (a, b) => Math.hypot(...a.map((value, i) => value - b[i]));
  let before = await pose();
  await page.keyboard.down('w');
  await page.waitForFunction(previous => {
    const position = window.BABYLON.EngineStore.LastCreatedScene.activeCamera.position.asArray();
    return Math.hypot(...position.map((value, i) => value - previous[i])) > 0.15;
  }, before.position);
  await page.keyboard.up('w');
  before = await pose();
  await page.mouse.move(700, 300);
  await page.mouse.wheel(0, -100);
  await page.waitForFunction(previous => {
    const position = window.BABYLON.EngineStore.LastCreatedScene.activeCamera.position.asArray();
    return Math.hypot(...position.map((value, i) => value - previous[i])) > 0.15;
  }, before.position);
  before = await pose();
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(750, 325, { steps: 5 });
  await page.mouse.up({ button: 'right' });
  let after = await pose();
  assert.ok(distance(before.rotation, after.rotation) > 0.01, 'RMB changes direction');
  assert.ok(distance(before.position, after.position) < 1e-6, 'RMB keeps the camera position');
  const pivot = await boardPoint(page, 0, 0);
  await page.mouse.move(pivot.x, pivot.y);
  before = await pose();
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(pivot.x + 80, pivot.y + 25, { steps: 8 });
  await page.mouse.up({ button: 'middle' });
  after = await pose();
  assert.ok(distance(before.position, after.position) > .1, 'Middle button orbits the camera');
  assert.ok(distance(before.rotation, after.rotation) > .01, 'Orbit keeps the camera looking at its pivot');
  assert.ok(Math.abs(Math.hypot(...before.position) - Math.hypot(...after.position)) < .01, 'Orbit preserves radius around field centre');
  await page.mouse.move(pivot.x + 110, pivot.y + 40);
  assert.ok(distance(after.position, (await pose()).position) < 1e-6, 'Releasing middle button stops orbit');
  await page.mouse.move(180, 300);
  before = await pose();
  await page.mouse.down();
  await page.mouse.move(250, 325, { steps: 6 });
  await page.mouse.up();
  after = await pose();
  assert.ok(distance(before.position, after.position) > 0.1, 'LMB on empty space pans');
  assert.ok(distance(before.rotation, after.rotation) < 1e-6, 'Panning preserves direction');
  await page.locator('#camera-reset').click();
  const figure = await page.evaluate(() => {
    const B = window.BABYLON, scene = B.EngineStore.LastCreatedScene;
    scene.render();
    const mesh = scene.meshes.find(mesh => mesh.metadata?.figureId && mesh.name.startsWith('body-'));
    const screen = B.Vector3.Project(mesh.getBoundingInfo().boundingSphere.centerWorld, B.Matrix.Identity(), scene.getTransformMatrix(), scene.activeCamera.viewport.toGlobal(scene.getEngine().getRenderWidth(), scene.getEngine().getRenderHeight()));
    return { id: mesh.metadata.figureId, x: screen.x, y: screen.y };
  });
  before = await pose();
  await page.mouse.move(figure.x, figure.y);
  await page.mouse.down();
  await page.mouse.move(figure.x + 80, figure.y, { steps: 8 });
  await page.mouse.up();
  await page.locator('#figure-actions').waitFor();
  after = await pose();
  assert.ok(distance(before.position, after.position) < 1e-6, 'Dragging a figure does not pan the camera');
  await page.locator('#handle-animation').click();
  assert.equal(await page.locator('#figure-clips').isVisible(), false, 'Single clip plays directly');
  await page.waitForFunction(id => {
    const scene = window.BABYLON.EngineStore.LastCreatedScene;
    return scene.getAnimatableByTarget(scene.getTransformNodeByName('figure:' + id)) !== null;
  }, figure.id);
  await page.locator('#handle-follow').click();
  before = await pose();
  await page.locator('#camera-exit').click();
  after = await pose();
  assert.ok(distance(before.position, after.position) < 1e-6, 'Leaving follow preserves the viewpoint');
  await page.locator('#open-camera-menu').click();
  assert.equal(await page.locator('[data-camera-mode]').count(), 2);
  before = await pose();
  await page.mouse.move(700, 300);
  await page.mouse.wheel(0, -100);
  after = await pose();
  assert.ok(distance(before.position, after.position) < 1e-6, 'Camera menus block navigation');
  await page.locator('#close-camera-menu').click();
  await page.locator('#camera-reset').click();
  console.log('Camera browser checks passed: WASD, wheel, LMB pan, RMB look, MMB orbit, object drag, follow exit, menu blocking.');
}
