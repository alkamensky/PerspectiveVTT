import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { makeScene } from '../src/core/project.js';
import { invitationURL } from '../src/network/invitations.js';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
const runtime = process.argv.includes('--game') ? join(root, 'game/resources/app') : root;
const { createLocalServer } = await import(pathToFileURL(join(runtime, 'server/local.mjs')));
const baseline = process.argv.includes('--baseline');
const shots = resolve(root, 'artifacts/session-cache');
await mkdir(shots, { recursive: true });
const dir = await mkdtemp(join(tmpdir(), 'pvtt-cache-'));
const server = await createLocalServer({ root: runtime, env: {
  PORT: '0', ROOM_PORT: '0', ROOM_HOST: '127.0.0.1', HOLLOWTABLE_EXTERNAL_CHECK: '0',
  HOLLOWTABLE_ASSETS: join(dir, 'assets'), HOLLOWTABLE_ROOMS: join(dir, 'rooms'),
} });
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge' });
try {
  const page = async () => browser.newPage({ viewport: { width: 1440, height: 960 } });
  const errors = [], requests = [];
  const gm = await page(), player = await page();
  await player.addInitScript(() => {
    window.WebSocket = class extends WebSocket {
      constructor(...args) { super(...args); window.roomSocket = this; }
    };
  });
  for (const p of [gm, player]) p.on('pageerror', e => errors.push(e.message));
  player.on('request', r => {
    const path = new URL(r.url()).pathname;
    if (path.startsWith('/api/rooms/') && path.includes('/assets/')) requests.push(path.split('/').pop());
  });
  const shot = (p, name) => p.screenshot({ path: join(shots, (baseline ? 'before-' : '') + name + '.jpg'), quality: 87 });
  await gm.goto(server.url + '/api/library/status');
  const a = makeScene('Северный док', { perspective: '2d', cols: 24, rows: 16, imageId: 'north', showGrid: true });
  const b = makeScene('Южный док', { ...a.config, imageId: 'south' });
  const fixture = { version: 1, activeId: a.id, scenes: [a, b] };
  const maps = await gm.evaluate(async () => {
    const results = [];
    for (const id of ['north', 'south']) {
      const first = id === 'north';
      const w = first ? 6000 : 1920, h = first ? 4000 : 1280;
      const canvas = new OffscreenCanvas(w, h);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      // Reproducible test terrain with fine detail, labels and contrasting edges.
      const pixels = ctx.createImageData(w, h);
      for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
        const d = ((x * y >>> 4) + (x ^ y)) % 16;
        pixels.data[i] = (first ? 24 : 96) + d;
        pixels.data[i+1] = (first ? 77 : 50) + d;
        pixels.data[i+2] = (first ? 99 : 44) + d;
        pixels.data[i+3] = 255;
      }
      ctx.putImageData(pixels, 0, 0);
      ctx.scale(w/1200, h/800);
      ctx.lineWidth = 3;
      ctx.strokeStyle = first ? '#56becc' : '#f6b560';
      for (let i = 0; i < 6; i++) {
        const x = 64 + i * 182;
        for (const y of [65, 558]) {
          ctx.fillStyle = '#122233';
          ctx.fillRect(x, y, 156, 169);
          ctx.strokeRect(x, y, 156, 169);
          for (let j = 0; j < 5; j++) ctx.strokeRect(x + 14, y + 16 + j*30, 128, 13);
        }
      }
      ctx.fillStyle = '#e8f4fa';
      ctx.font = 'bold 84px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(first ? 'NORTH   /   01' : 'SOUTH   /   02', 600, 427);
      const png = await canvas.convertToBlob({ type: 'image/png' });
      const response = await fetch('/api/library/assets?preserveId=1', { method: 'POST', body: png,
        headers: { 'X-Hollowtable-Asset': encodeURIComponent(JSON.stringify({ id, name: id + '.png', kind: 'image' })) } });
      if (!response.ok) throw Error('Fixture upload failed');
      const hash = async data => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data))).join('-');
      results.push({ size: png.size, digest: await hash(ctx.getImageData(0, 0, w, h).data), w, h });
    }
    return results;
  });
  assert.ok((await fetch(server.url + '/api/library/project', { method: 'PUT', body: JSON.stringify(fixture) })).ok);
  const ready = async (p, scene) => {
    await p.waitForFunction(name => {
      const engine = window.BABYLON?.EngineStore.Instances.find(e => e.getRenderingCanvas()?.id === 'render-canvas');
      return document.querySelector('#active-title')?.textContent === name &&
        engine?.scenes[0].getMeshByName('floor')?.material.diffuseTexture?.isReady();
    }, scene.name, { timeout: 60000 });
    await p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  assert.ok((await gm.goto(server.url)).ok()); await ready(gm, a);
  await gm.locator('#open-network').click(); await gm.locator('#network-opening-options > summary').click();
  await gm.locator('#network-create:enabled').waitFor();
  await shot(gm, '01-options');
  if (!baseline) assert.equal(await gm.locator('#network-map-quality').inputValue(), 'lossless');
  await gm.locator('#network-create').click();
  await gm.locator('#network-connected').waitFor();
  const { base, id, inviteToken } = await gm.evaluate(() => JSON.parse(sessionStorage.getItem('hollowtable-room-session-v1')));
  await gm.locator('#close-network').click();
  const joinRoom = async () => {
    await player.goto(invitationURL(base, id, inviteToken));
    await player.locator('#room-player-name').fill('Тест');
    await player.locator('#room-join-submit').click();
    await ready(player, a);
  };
  const change = async scene => {
    await gm.locator('#active-scene-button').click();
    await gm.locator('.scene-choice').filter({ hasText: scene.name }).click();
    await ready(player, scene);
  };
  const checkMap = async index => {
    const result = await player.evaluate(async () => {
      const engine = window.BABYLON.EngineStore.Instances.find(e => e.getRenderingCanvas()?.id === 'render-canvas');
      const texture = engine.scenes[0].getMeshByName('floor').material.diffuseTexture;
      const blob = await (await fetch(texture.url)).blob();
      const bitmap = await createImageBitmap(blob);
      const { width: w, height: h } = bitmap;
      const ctx = new OffscreenCanvas(w,h).getContext('2d');
      ctx.drawImage(bitmap, 0, 0); bitmap.close();
      const bytes = ctx.getImageData(0,0,w,h).data;
      const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).join('-');
      return { w, h, digest, size: blob.size, format: await blob.slice(8,12).text(),
        texture: [texture.getSize().width, texture.getSize().height] };
    });
    const { w, h, digest, size } = maps[index];
    console.log(w, h, size, '→', result.size, 'bytes, GPU', result.texture);
    assert.deepEqual([result.w, result.h, result.digest], [w,h,digest]);
    if (!baseline) {
      assert.equal(result.format, 'WEBP');
      assert.ok(result.size < size);
    }
  };
  await joinRoom(); await shot(player, '02-first'); await checkMap(0);
  await change(b); await shot(player, '03-switch'); await checkMap(1);
  if (!baseline) {
    await player.evaluate(() => { window.dropped = window.roomSocket; window.dropped.close(); });
    await player.waitForFunction(() => window.dropped !== window.roomSocket && window.roomSocket.readyState === 1 &&
      document.querySelector('#network-indicator').textContent === 'В комнате');
  }
  await change(a); await shot(player, '04-return');
  await checkMap(0);
  console.log('GETs after A → B → A', requests);
  assert.deepEqual(requests, baseline ? ['north','south','north'] : ['north','south']);
  await player.locator('#open-network').click();
  await player.locator('#network-connected details > summary').click();
  await shot(player, '05-leave');
  await player.locator('#network-leave').click();
  await player.locator('#room-link-form').waitFor();
  assert.equal(await player.evaluate(() => sessionStorage.getItem('hollowtable-room-session-v1')), null);
  await joinRoom(); await shot(player, '06-rejoin');
  assert.equal(requests.filter(id => id === 'north').length, baseline ? 3 : 2);
  console.log('GETs after exit and rejoin', requests);
  if (!baseline) {
    await player.reload();
    await ready(player, a);
    assert.deepEqual(requests, ['north', 'south', 'north', 'north']);
    console.log('GETs after tab reload', requests);
    const quality = await gm.evaluate(async () => {
      const { deliverMap } = await import('/src/network/model-delivery.js');
      const blob = await (await fetch('/api/library/assets/north')).blob();
      const copy = await deliverMap({ name: 'north.png', kind: 'image', blob }, 'quality');
      const bitmap = await createImageBitmap(copy.blob);
      const stats = [bitmap.width, bitmap.height, blob.size, copy.blob.size, copy.name];
      bitmap.close();
      return stats;
    });
    assert.deepEqual(quality.slice(0,3), [6000, 4000, maps[0].size]);
    assert.equal(quality[4], 'north.webp');
    assert.ok(quality[3] < quality[2]);
    console.log('Quality 96%', quality);
    await gm.locator('#open-network').click();
    gm.once('dialog', dialog => dialog.accept());
    await gm.locator('#network-close-room').click();
    await player.waitForFunction(() => document.querySelector('#network-indicator').textContent === 'Комната закрыта');
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await server.close();
  await rm(dir, { recursive: true, force: true });
}
