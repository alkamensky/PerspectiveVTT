import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, mkdir, readdir, rm, realpath } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { CampaignStore } from '../desktop/campaigns.mjs';
import { openDefaultLibrary } from '../server/library.mjs';

async function fixture(t) {
  const path = await mkdtemp(join(tmpdir(), 'perspective-campaigns-'));
  t.after(async () => {
    assert.ok(resolve(path).startsWith(resolve(tmpdir()) + sep));
    await rm(path, { recursive: true, force: true });
  });
  return path;
}

test('campaigns need no ruleset and isolate scenes, assets, extensions and room directories', async t => {
  const path = await fixture(t), store = await new CampaignStore(join(path, 'campaigns')).open();
  assert.deepEqual(await store.list(), []);
  const lancer = await store.create({ name: 'Пограничье', systemLabel: 'Lancer' });
  const mork = await store.create({ name: 'Пепел', systemLabel: 'Mörk Borg' });
  const a = store.get(lancer.id), b = store.get(mork.id);
  assert.equal(a.rulesetId, null); assert.equal(b.rulesetId, null);
  assert.notEqual(a.libraryPath, b.libraryPath); assert.notEqual(a.roomsPath, b.roomsPath);
  const libraryA = await openDefaultLibrary(a.libraryPath), libraryB = await openDefaultLibrary(b.libraryPath);
  const projectA = await libraryA.folder.loadProject(), projectB = await libraryB.folder.loadProject();
  assert.equal(projectA.scenes[0].figures.length, 0);
  projectA.scenes[0].name = 'Только в Lancer'; projectA.extensions = [{ id: 'local-test' }];
  await libraryA.folder.saveProject(projectA);
  await libraryA.folder.putAsset({ id: 'same-id', kind: 'image', name: 'map.png', blob: new Blob(['Lancer']) });
  await libraryB.folder.putAsset({ id: 'same-id', kind: 'image', name: 'map.png', blob: new Blob(['Mork']) });
  assert.equal(await (await libraryA.folder.getAsset('same-id')).blob.text(), 'Lancer');
  assert.equal(await (await libraryB.folder.getAsset('same-id')).blob.text(), 'Mork');
  assert.equal((await libraryB.folder.loadProject()).scenes[0].name, projectB.scenes[0].name);
  assert.equal((await libraryB.folder.loadProject()).extensions, undefined);
});

test('the GM catalog migrates disabled web packages once without copying switches or campaign data', async t => {
  const path = await fixture(t), store = await new CampaignStore(path).open();
  const a = await store.create({ name: 'Первая' }), b = await store.create({ name: 'Вторая' });
  const projectPath = id => join(store.get(id).libraryPath, 'project.json');
  const project = JSON.parse(await readFile(projectPath(a.id), 'utf8'));
  const manifest = { manifestVersion: 1, apiVersion: 1, id: 'test.weather', version: '1', name: 'Погода',
    audience: 'gm', manifestUrl: 'https://modules.example.org/weather/manifest.json', entry: 'index.html', permissions: ['scene.read', 'camera'] };
  const entry = { manifest, grants: ['camera'] };
  project.extensions = [{ ...entry, enabled: false, extra: 'private' }, { ...entry, manifest: { ...manifest, id: 'invalid!' } }];
  project.extensionData = { 'test.weather': 'private' };
  await writeFile(projectPath(a.id), JSON.stringify(project));
  const before = await readFile(projectPath(b.id), 'utf8');
  const [migrated] = await store.modules();
  assert.deepEqual(Object.keys(migrated), ['manifest', 'grants']);
  assert.deepEqual(migrated.grants, ['camera']);
  assert.equal(migrated.manifest.id, 'test.weather');
  assert.equal(await readFile(projectPath(b.id), 'utf8'), before);
  assert.equal(await readFile(projectPath(a.id), 'utf8'), JSON.stringify(project));
  const added = { ...entry, manifest: { ...manifest, id: 'test.notes', name: 'Заметки' } };
  await store.modules({ put: added });
  const reopened = await new CampaignStore(path).open();
  assert.deepEqual((await reopened.modules()).map(r => r.manifest.id), ['test.weather', 'test.notes']);
  await assert.rejects(reopened.modules({ put: { ...added, grants: ['scene.write'] } }));
  await assert.rejects(reopened.modules({ put: { ...entry, manifest: { ...manifest, manifestUrl: 'https://other.example/manifest.json' } } }));
  await reopened.modules({ remove: 'test.weather' });
  assert.deepEqual((await reopened.modules()).map(r => r.manifest.id), ['test.notes']);
  assert.equal((await readFile(join(path, 'modules.json'), 'utf8')).includes('private'), false);
  await writeFile(join(path, 'modules.json'), '{damaged');
  await assert.rejects(reopened.modules({ put: added }));
  assert.equal(await readFile(join(path, 'modules.json'), 'utf8'), '{damaged');
});

test('legacy campaigns are linked in place exactly once and metadata survives restart', async t => {
  const path = await fixture(t), legacy = join(path, 'assets', 'HOLLOWTABLE');
  const library = await openDefaultLibrary(legacy);
  const before = await readFile(join(legacy, 'project.json'), 'utf8');
  const store = await new CampaignStore(join(path, 'catalog')).open({ legacyLibrary: join(path, 'assets'), legacyRooms: join(path, 'old-rooms') });
  const [record] = await store.list();
  assert.equal(record.name, 'Моя кампания');
  await store.update(record.id, { name: 'Наш Lancer', systemLabel: 'Lancer' });
  await store.markOpened(record.id);
  const reopened = await new CampaignStore(join(path, 'catalog')).open({ legacyLibrary: legacy });
  const list = await reopened.list();
  assert.equal(list.length, 1); assert.equal(list[0].name, 'Наш Lancer'); assert.equal(list[0].systemLabel, 'Lancer'); assert.ok(list[0].lastOpenedAt);
  assert.equal(await readFile(join(legacy, 'project.json'), 'utf8'), before);
  assert.equal(await realpath(reopened.get(record.id).libraryPath), await realpath(legacy));
  assert.equal(reopened.get(record.id).roomsPath, join(path, 'old-rooms'));
  assert.deepEqual(await readdir(join(path, 'assets')), ['HOLLOWTABLE']);
});

test('invalid input cannot change paths or overwrite a damaged campaign catalog', async t => {
  const path = await fixture(t), store = await new CampaignStore(path).open();
  assert.throws(() => store.create({ name: '   ' }));
  assert.throws(() => store.create({ name: 'x', systemLabel: {} }));
  const record = await store.create({ name: 'Без правил', libraryPath: 'injected', rulesetId: 'mandatory' });
  assert.equal(store.get(record.id).rulesetId, null);
  assert.ok(store.get(record.id).libraryPath.startsWith(path + sep));
  await assert.rejects(store.update('../escape', { name: 'x' }));
  await writeFile(join(path, 'catalog.json'), '{damaged');
  await assert.rejects(new CampaignStore(path).open());
  assert.equal(await readFile(join(path, 'catalog.json'), 'utf8'), '{damaged');
});

test('a missing campaign is listed as unavailable without recreating its files', async t => {
  const path = await fixture(t), store = await new CampaignStore(path).open();
  const record = await store.create({ name: 'Недоступная' });
  const projectFile = join(store.get(record.id).libraryPath, 'project.json');
  await rm(projectFile);
  assert.equal((await store.list())[0].available, false);
  await assert.rejects(readFile(projectFile), { code: 'ENOENT' });
});

test('a damaged linked campaign does not block opening the existing campaign list', async t => {
  const path = await fixture(t), legacy = join(path, 'legacy');
  await openDefaultLibrary(legacy);
  const store = await new CampaignStore(join(path, 'catalog')).open({ legacyLibrary: legacy });
  await store.create({ name: 'Рабочая кампания' });
  await writeFile(join(legacy, 'project.json'), '{broken');
  const reopened = await new CampaignStore(join(path, 'catalog')).open({ legacyLibrary: legacy });
  const list = await reopened.list();
  assert.equal(list.length, 2);
  assert.equal(list.find(record => record.name === 'Моя кампания').available, false);
  assert.equal(list.find(record => record.name === 'Рабочая кампания').available, true);
  assert.equal(await readFile(join(legacy, 'project.json'), 'utf8'), '{broken');
});
