import assert from 'node:assert/strict';
import { cellCenter } from '../src/grids.js';

export async function undoScenario({ gm, player, at, shot, scene, flat, baseline, room }) {
  const name = flat ? '2d' : '3d';
  const picture = (page, step) => shot(page, name + '-' + step);
  const keys = page => page.keyboard.press('Control+z');
  async function until(fn, description) {
    for (let i = 0; i < 140; i++) {
      if (fn()) return;
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    throw new Error(description);
  }
  const members = [gm, player];
  for (const page of members) {
    await page.waitForFunction(() => document.getElementById('roster-count').textContent === '2');
    await page.mouse.move(510, 365); await page.mouse.wheel(0, -180);
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      const scene = BABYLON.EngineStore.Instances.find(e => e.getRenderingCanvas()?.id === 'render-canvas').scenes[0];
      window.checkpoint = { scene, camera: scene.activeCamera, matrix: [...scene.getTransformMatrix().m], frame: scene.getFrameId() };
    });
  }
  async function unchanged() {
    for (const page of members) assert.ok(await page.evaluate(() => {
      const { scene, camera, matrix, frame } = window.checkpoint;
      return !scene.isDisposed && camera === scene.activeCamera && scene.getFrameId() > frame &&
        matrix.every((n, i) => Math.abs(n - scene.getTransformMatrix().m[i]) < 1e-5);
    }), 'camera matrix or scene changed');
  }
  const count = n => until(() => room.marks.length === n, 'Expected ' + n + ' marks, got ' + room.marks.length);
  const tool = (page, mode) => page.click('[data-tool=' + mode + ']');
  const mode = (page, kind) => page.click('[data-ink=' + kind + ']');
  async function stroke(page, a, b, steps = 6) {
    await page.mouse.move(...a); await page.mouse.down(); await page.mouse.move(...b, { steps }); await page.mouse.up();
  }
  const [x, y] = await at(player, { x: -1, z: 0 });
  const w = flat ? 67 : 35;
  await tool(player, 'marker');
  await stroke(player, [x - w, y + w], [x - w, y - w]);
  await mode(player, 'arrow');
  await stroke(player, [x + w, y + w], [x + w, y - w]);
  await count(2);
  await tool(gm, 'marker'); await mode(gm, 'cell');
  await gm.mouse.click(...await at(gm, { x: -1, z: 0 })); await count(3);
  const original = room.marks.map(m => m.id);
  await mode(player, 'erase');
  if (!baseline) await picture(player, '01-before');
  await player.mouse.move(x - 2 * w, y); await player.mouse.down();
  // One sparse event crosses two strokes without touching either endpoint.
  await player.mouse.move(x + 2 * w, y);
  if (!baseline) await picture(player, '02-sweep');
  await player.mouse.up();
  if (baseline) {
    await picture(player, '00-click-only');
    assert.equal(room.marks.length, 3);
    return;
  }
  await count(1); assert.equal(room.marks[0].id, original[2]);
  await picture(gm, '03-remote');
  await keys(player); await count(3); assert.deepEqual(room.marks.map(m => m.id), original);
  await picture(gm, '04-restored');
  await player.mouse.move(x - 2 * w, y); await player.mouse.down(); await player.mouse.move(x + 2 * w, y);
  await player.keyboard.press('Escape'); await player.mouse.up();
  await count(3);
  await keys(player); await count(2); assert.equal(room.marks[0].id, original[0]);
  await keys(player); await count(1);
  await tool(gm, 'select'); await tool(player, 'select');
  const position = index => room.project.scenes[0].figures[index].position;
  const near = (a, b) => Math.hypot(a.x - b.x, a.z - b.z) < .02;
  const [first, second] = scene.figures.map(f => f.position);
  const moved = cellCenter(scene.config, 4, 6), other = cellCenter(scene.config, 9, 6);
  async function drag(page, index, to) {
    const start = await at(page, { ...position(index), y: flat ? .055 : .94 });
    const target = await at(page, to);
    await page.mouse.move(...start); await page.mouse.down();
    await page.mouse.move((target[0] + start[0]) / 2, (target[1] + start[1]) / 2, { steps: 6 });
    await page.waitForTimeout(410);
    await page.mouse.move(...target, { steps: 6 }); await page.mouse.up();
    await until(() => near(position(index), to), 'Drag not committed for ' + index);
    await page.waitForTimeout(150);
  }
  await picture(gm, '05-start');
  await drag(player, 0, moved);
  await drag(gm, 1, other);
  await picture(gm, '06-both');
  await tool(player, 'marker'); await mode(player, 'pen');
  await stroke(player, [x - w, y + w], [x + w, y - w]);
  await count(2); await picture(gm, '07-ink');
  await keys(player); await count(1); assert.ok(near(position(0), moved));
  await picture(gm, '08-undo-ink');
  const began = performance.now();
  await keys(player); await until(() => near(position(0), first), 'Long drag was not undone in one step');
  await Promise.all(members.map(page => page.waitForFunction(({ id, x, z }) => {
    const node = window.checkpoint.scene.getTransformNodeByName('figure:' + id);
    return node && Math.hypot(node.position.x - x, node.position.z - z) < .02;
  }, { id: scene.figures[0].id, ...first }, { timeout: 5000 })));
  console.log(name + ' Ctrl+Z to both model positions (local), ms:', Math.round(performance.now() - began));
  assert.ok(near(position(1), other));
  await picture(gm, '09-undo-move');
  await unchanged();
  await keys(gm); await until(() => near(position(1), second), 'GM move not undone');
  await tool(player, 'select');
  await drag(player, 0, moved);
  await drag(gm, 0, other);
  await keys(player);
  await player.waitForFunction(() => document.getElementById('toast').textContent.includes('Чужие изменения'));
  await picture(player, '10-conflict'); assert.ok(near(position(0), other));
  await unchanged();
  await keys(gm); await until(() => near(position(0), moved), 'GM undo after conflict');
  await keys(gm); await count(0);
  await unchanged();
  console.log(name + ' personal undo, permissions, camera and conflict checks passed');
}
