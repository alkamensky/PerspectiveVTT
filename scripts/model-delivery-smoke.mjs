import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync, gzipSync } from 'node:zlib';
import { Document, WebIO } from '@gltf-transform/core';
import { TorusKnotGeometry } from 'three';
import { chromium } from 'playwright';
import { makeScene, makeFigure } from '../src/core/project.js';
import { invitationURL } from '../src/network/invitations.js';

// A deterministic 4K texture with incompressible RGB detail, generated locally.
function texture(seed = 42) {
  function uint(value) { const result = Buffer.alloc(4); result.writeUInt32BE(value); return result; }
  function chunk(name, data) {
    const bytes = Buffer.concat([Buffer.from(name), data]);
    return Buffer.concat([uint(data.length), bytes, uint(crc32(bytes))]);
  }
  const pixels = Buffer.alloc(4096 * (4096 * 3 + 1));
  for (let i = 0; i < pixels.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    if (i % 12289) pixels[i] = seed >>> 24;
  }
  return new Uint8Array(Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([uint(4096), uint(4096), Buffer.from([8,2,0,0,0])])),
    chunk('IDAT', deflateSync(pixels, { level: 1 })), chunk('IEND', Buffer.alloc(0)),
  ]));
}

const heavy = process.argv.includes('--heavy');
async function fixture(index) {
  const geo = new TorusKnotGeometry(1, .2 + index / 300, heavy ? 960 : index ? 130 : 420, heavy ? 285 : index ? 60 : 100, 2, 3 + index % 4).toNonIndexed();
  const doc = new Document(), buffer = doc.createBuffer(), prim = doc.createPrimitive();
  for (const [semantic, attr] of [['POSITION','position'], ['NORMAL','normal'], ['TEXCOORD_0','uv']]) {
    const { itemSize, array } = geo.attributes[attr];
    prim.setAttribute(semantic, doc.createAccessor().setType('VEC' + itemSize).setArray(array).setBuffer(buffer));
  }
  const colors = [[.2,.72,.92,1],[.96,.5,.15,1],[.33,.89,.54,1],[.77,.41,.88,1]];
  const material = doc.createMaterial().setMetallicFactor(.12).setBaseColorFactor(colors[index % 4]);
  if (!index) material.setBaseColorTexture(doc.createTexture().setImage(texture()).setMimeType('image/png'));
  doc.createScene().addChild(doc.createNode('Knot').setMesh(doc.createMesh('Knot').addPrimitive(prim.setMaterial(material))));
  return new WebIO().writeBinary(doc);
}

const root = fileURLToPath(new URL('../', import.meta.url));
const dir = await mkdtemp(join(tmpdir(), 'perspective-model-test-'));
const shots = join(root, 'artifacts', heavy ? 'heavy-models' : 'room-models');
await mkdir(shots, { recursive: true });
const port = heavy ? 5225 : 5227;
const base = 'http://127.0.0.1:' + port;
const server = spawn(process.execPath, ['server.mjs'], {
  cwd: root, windowsHide: true, stdio: ['ignore', 'ignore', 'inherit'],
  env: { ...process.env, PORT: String(port), ROOM_PORT: String(port + 1), ROOM_HOST: '127.0.0.1', HOLLOWTABLE_ASSETS: dir, HOLLOWTABLE_ROOMS: join(dir, 'rooms') },
});
let browser;
try {
  for (let i = 0; i < 80; i++) {
    if (await fetch(base).then(r => r.ok, () => false)) break;
    await new Promise(resolve => setTimeout(resolve, 125));
  }
  const status = await (await fetch(base + '/api/library/status')).json();
  assert.equal(resolve(status.path), resolve(dir));
  const scene = makeScene('Сорок фигурок');
  let original = 0, oldGzip = 0;
  for (let index = 0; index < 40; index++) {
    const body = await fixture(index), id = 'knot-' + index;
    if (heavy) assert.ok(body.length > 50 * 1024 ** 2);
    original += body.length;
    oldGzip += gzipSync(body, { level: 1 }).length;
    const meta = { id, name: id + '.glb', kind: 'figure' };
    const response = await fetch(base + '/api/library/assets?preserveId=1', {
      method: 'POST', headers: { 'X-Hollowtable-Asset': encodeURIComponent(JSON.stringify(meta)) }, body,
    });
    assert.ok(response.ok);
    scene.figures.push(makeFigure('glb', 'Узел ' + (index + 1), { x: (index % 8 - 3.5) * 2, z: (Math.floor(index / 8) - 2) * 2 }, id));
  }
  const project = { version: 1, activeId: scene.id, scenes: [scene] };
  assert.ok((await fetch(base + '/api/library/project', { method: 'PUT', body: JSON.stringify(project) })).ok);
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge' });
  const errors = [];
  const page = async () => {
    const p = await browser.newPage({ viewport: { width: 1440, height: 960 } });
    p.on('pageerror', e => errors.push(e.message));
    p.setDefaultTimeout(120000);
    return p;
  };
  const shot = (p, name) => p.screenshot({ path: join(shots, name + '.jpg'), quality: 87, mask: [p.locator('#network-invite:visible')], maskColor: '#21364a' });
  const gm = await page();
  gm.on('requestfailed', r => console.error(r.method(), r.url().split('/').pop(), r.failure()?.errorText));
  gm.on('console', m => { if (m.text().startsWith('Prepared ')) console.log(m.text()); });
  const fullScene = () => window.BABYLON?.EngineStore.Instances.some(e => e.scenes.some(s =>
    s.meshes.filter(m => m.name.endsWith(':Knot')).length === 40 && !s.getMeshByName('loading-model')));
  let credentials;
  if (heavy) {
    // Measure delivery separately from rendering 2 GB of originals on the GM's GPU.
    await gm.goto(base + '/api/library/status');
    credentials = await gm.evaluate(async project => {
      const { ServerLibrary } = await import('/src/storage/server.js');
      const { deliverModel } = await import('/src/network/model-delivery.js');
      const { roomRequest } = await import('/src/network/client.js');
      const { url, key } = await (await fetch('/api/multiplayer/setup')).json();
      const { id, token, inviteToken } = await roomRequest(url, '/api/rooms', { token: key, body: { project } });
      const library = new ServerLibrary();
      for (const { assetId } of project.scenes[0].figures) {
        const asset = await library.getAsset(assetId, { modelBytes: true });
        const { blob, ...details } = await deliverModel(asset);
        if (details.delivery !== 'compact') throw Error('Expected compact model ' + assetId);
        const meta = { name: asset.name, kind: asset.kind, ...details };
        const response = await fetch(url + '/api/rooms/' + id + '/assets/' + assetId, { method: 'POST', body: blob,
          headers: { Authorization: 'Bearer ' + token, 'X-Hollowtable-Asset': encodeURIComponent(JSON.stringify(meta)) } });
        if (!response.ok) throw Error('Upload failed ' + response.status);
        console.log('Prepared ' + assetId);
      }
      return { id, token, inviteToken, base: url };
    }, project);
  } else {
    await gm.goto(base);
    await gm.getByText(scene.name, { exact: true }).first().waitFor();
    await gm.waitForFunction(fullScene);
    await gm.locator('#open-network').click();
    await gm.locator('#network-create:enabled').waitFor();
    await gm.locator('#network-opening-options > summary').click();
    assert.equal(await gm.locator('#network-model-quality').inputValue(), 'compact');
    await shot(gm, '01-mode');
    await gm.locator('#network-create').click();
    await gm.locator('#network-connected').waitFor();
    credentials = await gm.evaluate(() => JSON.parse(sessionStorage.getItem('hollowtable-room-session-v1')));
    await gm.locator('#network-model-size').waitFor();
    await shot(gm, '02-progress');
    await gm.getByText('Материалы текущей сцены переданы.', { exact: true }).waitFor();
  }
  const snapshot = await (await fetch(credentials.base + '/api/rooms/' + credentials.id + '/session',
    { headers: { Authorization: 'Bearer ' + credentials.token } })).json();
  assert.equal(snapshot.assets.length, 40);
  assert.ok(snapshot.assets.every(a => a.delivery === 'compact'));
  assert.equal(new Set(snapshot.assets.map(a => a.hash)).size, 40);
  assert.equal(snapshot.assets.reduce((n,a) => n + a.sourceSize, 0), original);
  if (!heavy) await shot(gm, '03-sizes');
  const player = await page();
  await player.goto(invitationURL(credentials.base, credentials.id, credentials.inviteToken));
  await player.locator('#room-player-name').fill('Наблюдатель');
  await player.locator('#room-join-submit').click();
  await player.waitForFunction(fullScene);
  const bytes = await player.evaluate(() => performance.getEntriesByType('resource')
    .filter(r => r.name.includes('/assets/knot-')).map(r => [r.encodedBodySize, r.decodedBodySize]));
  assert.equal(bytes.length, 40);
  const wire = bytes.reduce((n, b) => n + b[0], 0);
  const decoded = bytes.reduce((n, b) => n + b[1], 0);
  assert.equal(decoded, snapshot.assets.reduce((n,a) => n + a.size, 0));
  assert.ok(wire > 0 && wire < oldGzip / 3);
  assert.deepEqual(await player.evaluate(() => caches.keys()), []);
  await shot(player, '04-player');
  const cached = await gm.evaluate(async () => (await (await caches.open('perspective-room-models')).keys()).length);
  assert.equal(cached, 40);
  if (!heavy) {
    let rereads = 0, workers = 0;
    gm.on('request', r => { if (r.url().includes('/api/library/assets/knot-')) rereads++; });
    gm.on('worker', () => workers++);
    await gm.getByText('Действия с партией', { exact: true }).click();
    await gm.locator('#network-leave').click();
    await gm.locator('#network-create').click();
    await gm.getByText('Материалы текущей сцены переданы.', { exact: true }).waitFor();
    await gm.locator('#network-model-size').filter({ hasText: '40 шт.' }).waitFor();
    assert.equal(rereads, 0);
    assert.equal(workers, 0);
  }
  assert.deepEqual(errors, []);
  console.log({ original, oldGzip, decoded, wire, cached, rendered: bytes.length });
} finally {
  await browser?.close();
  server.kill();
  if (!resolve(dir).startsWith(resolve(tmpdir()) + sep + 'perspective-model-test-')) throw Error('Unexpected temporary folder');
  await rm(dir, { recursive: true, force: true, maxRetries: 5 });
}
