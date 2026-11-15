import test from 'node:test';
import assert from 'node:assert/strict';
import { FolderLibrary } from '../src/storage/folder.js';
import { Directory } from './helpers/directory.mjs';
import { makeScene } from '../src/core/project.js';

const record = (id, kind = 'figure') => ({ id, kind, name: 'Робот.glb', blob: new File(['same model bytes'], 'Робот.glb'), createdAt: 1 });
function project() { const scene = makeScene('Saved'); return { version: 1, activeId: scene.id, scenes: [scene] }; }

test('folder deduplicates bytes and reopens all metadata and scene references', async () => {
  const root = new Directory();
  const library = await new FolderLibrary(root).open();
  const first = await library.putAsset(record('first'));
  assert.equal((await library.putAsset(record('second'))).id, 'first');
  const prop = await library.putAsset(record('prop', 'prop'));
  assert.deepEqual(prop.path, first.path);
  assert.equal((await library.listAssets()).length, 2);
  assert.equal(root.directories.get('Персонажи').files.size, 1);
  const data = project();
  data.scenes[0].figures.push({ id: 'figure', assetId: first.id });
  await library.saveProject(data);
  assert.ok(root.directories.has('Карты') && root.directories.has('Объекты'));
  const reopened = await new FolderLibrary(root).open();
  assert.deepEqual(await reopened.loadProject(), data);
  assert.equal(await (await reopened.getAsset(first.id)).blob.text(), 'same model bytes');
  await reopened.verify();
});

test('migration preserves IDs while sharing identical files', async () => {
  const root = new Directory();
  const library = await new FolderLibrary(root).open();
  await library.putAsset(record('old-id-a'), true);
  await library.putAsset(record('old-id-b'), true);
  assert.equal((await library.listAssets()).length, 2);
  assert.equal(root.directories.get('Персонажи').files.size, 1);
  assert.equal(await (await library.getAsset('old-id-b')).blob.text(), 'same model bytes');
});

test('concurrent project writes keep ordered snapshots and empty libraries have a manifest', async () => {
  const root = new Directory();
  const library = await new FolderLibrary(root).open();
  const data = project();
  const first = library.saveProject(data);
  data.scenes[0].name = 'Latest';
  const second = library.saveProject(data);
  await Promise.all([first, second]);
  assert.equal((await library.loadProject()).scenes[0].name, 'Latest');
  assert.ok(root.files.has('library.json'));
});

test('failed index write preserves the previous catalog and queue recovers', async () => {
  const root = new Directory();
  const library = await new FolderLibrary(root).open();
  await library.putAsset(record('first'));
  root.failWrite = 'library.json';
  await assert.rejects(library.putAsset({ ...record('second'), blob: new Blob(['new bytes']) }));
  assert.equal((await library.listAssets()).length, 1);
  assert.equal(JSON.parse(await root.files.get('library.json').text()).assets.length, 1);
  root.failWrite = null;
  await library.saveProject(project());
});

test('deleted managed file is restored by reimport; externally modified file is not overwritten', async () => {
  const root = new Directory();
  const library = await new FolderLibrary(root).open();
  const asset = await library.putAsset(record('first'));
  const directory = root.directories.get(asset.path[0]);
  directory.files.delete(asset.path[1]);
  assert.equal((await library.putAsset(record('second'))).id, asset.id);
  directory.files.set(asset.path[1], new File(['manually changed'], asset.path[1]));
  await assert.rejects(library.putAsset(record('third')), /изменён вне игры/);
  assert.equal(await directory.files.get(asset.path[1]).text(), 'manually changed');
});

test('invalid catalogs and paths cannot overwrite files or escape category directories', async () => {
  const root = new Directory();
  root.files.set('library.json', new File([JSON.stringify({ version: 1, assets: [{ path: ['..', 'outside.glb'] }] })], 'library.json'));
  await assert.rejects(new FolderLibrary(root).open(), /путь/);
  assert.equal(root.directories.size, 0);
});
