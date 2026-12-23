import test from 'node:test';
import assert from 'node:assert/strict';
import { localModulePath, validateManifest, webURL } from '../src/extensions/manifest.js';
import { canLoad, requirePermission, jsonData } from '../src/extensions/policy.js';
import { createExtensionAPI } from '../src/extensions/api.js';
import { createCommands } from '../src/core/commands.js';
import { makeScene, makeFigure } from '../src/core/project.js';

const manifest = (patch = {}) => validateManifest({ manifestVersion: 1, apiVersion: 1, id: 'org.test.extension', name: 'Test', version: '1.0', audience: 'everyone', entry: './index.html', permissions: ['scene.read', 'scene.write', 'scene.manage', 'storage', 'selection', 'library.read', 'ui'], ...patch }, 'https://test.pages.dev/manifest.json');
function fixture(role = 'gm') {
  const session = { role, playerId: 'p1' };
  const active = makeScene('Test');
  active.figures = [makeFigure('stock', 'Owned', { x: 0, y: 0, z: 0 }), makeFigure('stock', 'Other', { x: 1, y: 0, z: 0 }), makeFigure('stock', 'Secret', { x: 2, y: 0, z: 0 })];
  active.figures[0].owners = ['p1']; active.figures[2].visible = false;
  const state = { active, project: { scenes: [active] }, view: { selectedId: null, updateItem() {}, addItem: async () => {}, removeItem() {}, select(id) { this.selectedId = id; }, configure: async () => {} } };
  let saves = 0, refreshes = 0;
  const commands = createCommands(state);
  const record = { manifest: manifest(), grants: manifest().permissions, enabled: true };
  const api = createExtensionAPI({ state, commands, session, persist() { saves++; }, refresh() { refreshes++; }, notify() {}, openScene: async id => commands.openScene(id), listAssets: async () => [], ui: { emit() {} } });
  return { state, commands, record, api, session, figures: active.figures, saves: () => saves, refreshes: () => refreshes };
}
test('manifest resolves static hosting URLs and rejects executable URLs, foreign entries and incompatible APIs', () => {
  assert.equal(manifest().entry, 'https://test.pages.dev/index.html');
  assert.equal(webURL('http://localhost:5198/manifest.json'), 'http://localhost:5198/manifest.json');
  for (const url of ['javascript:alert(1)', 'data:text/html,a', 'file:///C:/x', 'http://example.com/x', 'https://user:pass@test.com/x']) assert.throws(() => webURL(url));
  for (const patch of [{ apiVersion: 2 }, { audience: 'admin' }, { permissions: ['filesystem'] }, { id: '__proto__' }, { entry: 'https://other.com/app' }]) assert.throws(() => manifest(patch));
});
test('local SDK modules load through the player room while external entries keep their host', () => {
  const path = '/examples/extensions/initiative/index.html?v=1#panel';
  for (const host of ['127.0.0.1', 'localhost', '[::1]']) {
    assert.equal(localModulePath('http://' + host + ':5173' + path), path);
  }
  assert.equal(localModulePath('https://example.org' + path), null);
  assert.equal(localModulePath('http://127.0.0.1:8080/index.html'), null);
});
test('GM-only extensions and revoked grants are enforced independently of button visibility', () => {
  const f = fixture('player');
  const gm = { ...f.record, manifest: manifest({ audience: 'gm' }) };
  assert.equal(canLoad(gm.manifest, f.session), false);
  assert.throws(() => requirePermission(gm, f.session, 'scene.read'));
  assert.throws(() => requirePermission({ ...f.record, enabled: false }, f.session, 'scene.read'));
  assert.throws(() => requirePermission({ ...f.record, grants: [] }, f.session, 'scene.write'));
});
test('player can move all visible figures regardless of owners but cannot edit hidden figures or GM capabilities', async () => {
  const f = fixture('player');
  assert.equal((await f.api.call(f.record, 'figures.get')).length, 2);
  const own = f.figures[0], other = f.figures[1], secret = f.figures[2];
  await f.api.call(f.record, 'figures.update', { items: [{ id: own.id, name: 'Updated' }] });
  assert.equal(own.name, 'Updated'); assert.equal(f.saves(), 1); assert.equal(f.refreshes(), 1);
  other.owners = ['p2'];
  await f.api.call(f.record, 'figures.update', { items: [{ id: other.id, position: { x: 2, y: 0, z: 3 }, rotation: 45 }] });
  assert.equal(other.position.x, 2.5); assert.equal(other.rotation, 45);
  await f.api.call(f.record, 'storage.set', { scope: 'figure', id: other.id, value: { hp: 5 } });
  assert.deepEqual(await f.api.call(f.record, 'storage.get', { scope: 'figure', id: other.id }), { hp: 5 });
  for (const item of [{ id: secret.id, name: 'No' }, { id: own.id, owners: ['p2'] }, { id: own.id, visible: false }]) await assert.rejects(f.api.call(f.record, 'figures.update', { items: [item] }));
  for (const method of ['scene.list', 'scene.update', 'figures.add', 'library.list']) await assert.rejects(f.api.call(f.record, method, {}));
  await assert.rejects(f.api.call(f.record, 'storage.set', { scope: 'project', value: {} }));
  await assert.rejects(f.api.call(f.record, 'storage.get', { scope: 'figure', id: secret.id }));
});
test('batch updates validate all entries before writing and synchronize view, snap and save', async () => {
  const f = fixture(); const own = f.figures[0], other = f.figures[1];
  await assert.rejects(f.api.call(f.record, 'figures.update', { items: [{ id: own.id, name: 'Partial' }, { id: other.id, scale: -1 }] }));
  assert.equal(own.name, 'Owned'); assert.equal(f.saves(), 0);
  await assert.rejects(f.api.call(f.record, 'figures.update', { items: [{ id: own.id, position: { x: Infinity, y: 0, z: 1 } }] }));
  const changed = [];
  f.state.view.updateItem = item => changed.push(item.id);
  await f.api.call(f.record, 'figures.update', { items: [{ id: own.id, position: { x: 1.2, y: 0, z: 2.2 }, scale: 2, owners: ['p1'] }] });
  assert.equal(own.position.x, 1.5); assert.deepEqual(changed, [own.id]); assert.equal(f.saves(), 1);
  const snapshot = await f.api.call(f.record, 'figures.get'); snapshot[0].position.x = 900;
  assert.notEqual(own.position.x, 900);
});
test('failed asynchronous model creation rolls back data and view and releases busy state', async () => {
  const f = fixture(); let removed = 0;
  f.state.view.addItem = async () => { throw new Error('Model failed'); };
  f.state.view.removeItem = () => removed++;
  await assert.rejects(f.api.call(f.record, 'figures.add', { name: 'New' }), /Model failed/);
  assert.equal(f.state.active.figures.length, 3); assert.equal(removed, 1); assert.equal(f.saves(), 0); assert.equal(f.state.uiBusy, false);
});
test('extension data is namespaced, survives JSON reload and is excluded from scene snapshots', async () => {
  const f = fixture('player'); const id = f.figures[0].id;
  await f.api.call(f.record, 'storage.set', { scope: 'figure', id, value: { hp: 7, initiative: 12 } });
  const second = { ...f.record, manifest: manifest({ id: 'org.other.extension' }) };
  assert.equal(await f.api.call(second, 'storage.get', { scope: 'figure', id }), null);
  assert.deepEqual(await f.api.call(f.record, 'storage.get', { scope: 'figure', id }), { hp: 7, initiative: 12 });
  const figures = await f.api.call(f.record, 'figures.get'); assert.equal('extensionData' in figures[0], false);
  assert.equal(JSON.parse(JSON.stringify(f.state.project)).scenes[0].figures[0].extensionData[f.record.manifest.id].hp, 7);
  assert.throws(() => jsonData(JSON.parse('{"__proto__":{"polluted":true}}')));
  await assert.rejects(f.api.call(f.record, 'storage.set', { scope: 'figure', id, value: 'x'.repeat(70000) }));
  assert.equal({}.polluted, undefined);
  assert.deepEqual(await f.api.call(f.record, 'storage.getMany', { ids: [id] }), [{ id, value: { hp: 7, initiative: 12 } }]);
  await assert.rejects(f.api.call(f.record, 'storage.getMany', { ids: [f.figures[2].id] }));
  await assert.rejects(f.api.call(f.record, 'storage.get', { scope: 'gm' }));
});
test('GM private data is separate from public data and disabled extensions cannot use even session methods', async () => {
  const f = fixture();
  await f.api.call(f.record, 'storage.set', { scope: 'gm', value: { secret: 7 } });
  assert.equal(await f.api.call(f.record, 'storage.get', { scope: 'project' }), null);
  assert.deepEqual(await f.api.call(f.record, 'storage.get', { scope: 'gm' }), { secret: 7 });
  f.record.enabled = false;
  await assert.rejects(f.api.call(f.record, 'session.get'));
});
test('permission removal stops data access and commands emit changes for ordinary UI edits too', async () => {
  const f = fixture(); f.record.grants = [];
  await assert.rejects(f.api.call(f.record, 'figures.get'), /Нет разрешения/);
  const changes = [];
  const commands = createCommands(f.state, method => changes.push(method));
  commands.figure(f.figures[0].id); commands.updateFigure(f.figures[0].id, { rotation: 30 }); commands.updateConfig({ snap: false });
  assert.deepEqual(changes, ['updateFigure', 'updateConfig']);
});
