import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { openDefaultLibrary, serveLibrary } from '../server/library.mjs';
import { NodeDirectory } from '../server/directory.mjs';
import { createLocalServer } from '../server/local.mjs';

async function workspace(t) {
  const directory = await mkdtemp(join(tmpdir(), 'hollowtable-server-'));
  t.after(async () => {
    assert.ok(resolve(directory).startsWith(resolve(tmpdir()) + sep));
    await rm(directory, { recursive: true, force: true });
  });
  return directory;
}

test('the private GM catalog discovers local module manifests without enabling them', async t => {
  const root = await workspace(t), packages = join(root, 'examples', 'extensions');
  for (const name of ['initiative', 'weather effects', 'other']) {
    await mkdir(join(packages, name), { recursive: true });
    if (name !== 'other') await writeFile(join(packages, name, 'manifest.json'), '{}');
  }
  const local = await createLocalServer({ root, env: { PORT: '0', HOLLOWTABLE_MULTIPLAYER: '0', HOLLOWTABLE_ASSETS: join(root, 'assets') } });
  t.after(() => local.close());
  const url = local.url + '/api/modules';
  const project = () => readFile(join(root, 'assets', 'project.json'), 'utf8');
  const before = await project();
  assert.deepEqual((await (await fetch(url)).json()).sort(), [
    '/examples/extensions/initiative/manifest.json', '/examples/extensions/weather%20effects/manifest.json',
  ]);
  assert.equal((await fetch(url, { method: 'POST' })).status, 405);
  assert.equal((await fetch(url, { headers: { Origin: 'https://example.org' } })).status, 403);
  assert.equal(await project(), before);
});

test('default library creates disk project immediately and deduplicates actual files across restarts', async t => {
  const path = await workspace(t);
  const library = await openDefaultLibrary(path);
  assert.equal(library.fresh, true);
  assert.ok(JSON.parse(await readFile(join(path, 'project.json'))).scenes.length);
  assert.deepEqual((await readdir(path)).sort(), ['library.json', 'project.json', 'Карты', 'Объекты', 'Персонажи', 'Текстуры', 'Сцены'].sort());
  const zip = await library.folder.putAsset({ id: 'islands', name: 'islands.zip', kind: 'scene', blob: new Blob(['archive']) });
  assert.equal(zip.path[0], 'Сцены');
  const asset = await library.folder.putAsset({ id: 'first', name: 'hero.glb', kind: 'figure', blob: new Blob(['model']) });
  const reopened = await openDefaultLibrary(path);
  assert.equal(reopened.fresh, false);
  assert.equal(await (await reopened.folder.getAsset('islands')).blob.text(), 'archive');
  const duplicate = await reopened.folder.putAsset({ id: 'second', name: 'copy.glb', kind: 'figure', blob: new Blob(['model']) });
  assert.equal(duplicate.id, asset.id);
  assert.equal(await readFile(join(path, ...asset.path), 'utf8'), 'model');
  assert.equal((await readdir(join(path, 'Персонажи'))).length, 1);
  await reopened.folder.verify();
});

test('existing assets/HOLLOWTABLE is reused without copying and damaged project is preserved', async t => {
  const path = await workspace(t);
  const nested = join(path, 'HOLLOWTABLE');
  await openDefaultLibrary(nested);
  assert.equal((await openDefaultLibrary(path)).path, nested);
  assert.deepEqual(await readdir(path), ['HOLLOWTABLE']);
  await writeFile(join(nested, 'project.json'), '{damaged');
  await assert.rejects(openDefaultLibrary(path));
  assert.equal(await readFile(join(nested, 'project.json'), 'utf8'), '{damaged');
});

test('directory rejects paths outside the library', async t => {
  const directory = await NodeDirectory.create(await workspace(t));
  for (const name of ['..', '../outside', 'C:\\outside', 'file:stream']) {
    await assert.rejects(directory.getFileHandle(name, { create: true }));
    await assert.rejects(directory.getDirectoryHandle(name, { create: true }));
  }
});

test('library API persists bytes and rejects external origins and malformed projects', async t => {
  const path = await workspace(t);
  const library = await openDefaultLibrary(path);
  async function call(route, method = 'GET', body = '', headers = {}) {
    const request = Readable.from([Buffer.from(body)]);
    request.method = method;
    request.headers = { host: '127.0.0.1:5198', ...headers };
    const chunks = [];
    const response = new Writable({ write(chunk, encoding, done) { chunks.push(chunk); done(); } });
    response.writeHead = status => { response.status = status; };
    await serveLibrary(request, response, new URL('http://127.0.0.1:5198/api/library/' + route), library);
    response.body = Buffer.concat(chunks);
    response.chunks = chunks.length;
    return response;
  }
  assert.equal((await call('status', 'GET', '', { origin: 'https://external.example' })).status, 403);
  assert.equal((await call('project', 'PUT', '{"version":1,"scenes":[]}')).status, 400);
  const uploaded = await call('assets', 'POST', 'bytes', { 'x-hollowtable-asset': encodeURIComponent(JSON.stringify({ id: 'asset', name: 'map.png', kind: 'image' })) });
  assert.equal(uploaded.status, 200);
  const metadata = JSON.parse(uploaded.body);
  assert.equal(await readFile(join(path, ...metadata.path), 'utf8'), 'bytes');
  assert.equal((await call('assets/asset')).body.toString(), 'bytes');
  const glb = Buffer.alloc(1024 * 1024, 17);
  await call('assets', 'POST', glb, { 'x-hollowtable-asset': encodeURIComponent(JSON.stringify({ id: 'large', name: 'model.glb', kind: 'figure' })) });
  const streamed = await call('assets/large');
  assert.ok(streamed.chunks > 1);
  assert.deepEqual(streamed.body, glb);
  assert.equal((await call('verify', 'POST')).status, 200);
});
