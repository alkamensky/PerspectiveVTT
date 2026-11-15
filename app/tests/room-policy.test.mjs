import test from 'node:test';
import assert from 'node:assert/strict';
import { makeScene, makeFigure } from '../src/core/project.js';
import { diffProject, applyOperations, safeJSON, assetReferences } from '../src/network/protocol.js';
import { visibleProject, updateProject, validateProject } from '../server/roomPolicy.mjs';

function fixture() {
  const a = makeScene('Active'), b = makeScene('Private preparation');
  const one = makeFigure('stock', 'Shared', { x: .5, y: 0, z: .5 }); one.assetId = 'public-file';
  const secret = { ...makeFigure('glb', 'Secret boss', { x: 2.5, y: 0, z: .5 }, 'secret-file'), visible: false };
  a.figures = [one, secret];
  const extensions = ['everyone', 'gm'].map(audience => ({ enabled: true, manifest: { id: `org.test.${audience}`, audience }, grants: ['storage'] }));
  one.extensionData = { 'org.test.gm': { secret: 10 }, 'org.test.everyone': { hp: 7 } };
  const project = { version: 1, activeId: a.id, scenes: [a, b], extensions, extensionPrivateData: { token: 'never send' }, libraryFolders: [{ name: 'Secret folder' }] };
  return { project, a, b, one, secret };
}

test('2D scenes synchronize tokens and reference only their map and token images', () => {
  const { project, a } = fixture();
  a.config.perspective = '2d'; a.config.imageId = 'flat-map'; a.config.mapId = 'unused-3d-map';
  a.figures.push(makeFigure('token', 'Portrait', { x: .5, y: 0, z: .5 }, 'portrait'));
  validateProject(project);
  const visible = visibleProject(project, 'player');
  assert.equal(visible.scenes[0].config.perspective, '2d');
  assert.deepEqual([...assetReferences(visible)].sort(), ['flat-map', 'portrait']);
  a.config.perspective = '3d'; assert.ok(assetReferences(project).has('unused-3d-map'));
  a.config.perspective = '4d'; assert.throws(() => validateProject(project));
});
test('player snapshot contains active visible scene only and no private extension data or library', () => {
  const f = fixture(), player = visibleProject(f.project, 'player');
  assert.equal(player.scenes.length, 1); assert.equal(player.scenes[0].figures.length, 1);
  assert.equal(player.extensions.length, 1); assert.equal(player.extensionPrivateData, undefined); assert.equal(player.libraryFolders, undefined);
  assert.equal(player.scenes[0].figures[0].extensionData['org.test.gm'], undefined);
  assert.deepEqual([...assetReferences(player)], ['public-file']);
  assert.equal(JSON.stringify(player).includes('Secret'), false);
});
test('identified deltas round trip scene additions, removals, properties and namespace data', () => {
  const f = fixture(), next = structuredClone(f.project);
  next.scenes[0].figures.reverse(); next.scenes[0].figures.find(x => x.id === f.one.id).rotation = 90;
  next.scenes.push(makeScene('New')); next.activeId = next.scenes.at(-1).id; next.scenes = next.scenes.filter(s => s.id !== f.b.id);
  const applied = applyOperations(structuredClone(f.project), diffProject(f.project, next));
  assert.equal(applied.activeId, next.activeId); assert.equal(applied.scenes.length, 2);
  assert.equal(applied.scenes[0].figures.find(x => x.id === f.one.id).rotation, 90);
  assert.deepEqual(visibleProject(applied, 'player'), visibleProject(next, 'player'));
});
test('players move all visible miniatures, server snaps and disjoint concurrent changes merge', () => {
  const f = fixture(); f.one.owners = ['another-player'];
  const renamed = updateProject(f.project, [{ scope: 'figure', sceneId: f.a.id, id: f.one.id, patch: { name: 'GM rename' } }], 'gm');
  const moved = updateProject(renamed, [{ scope: 'figure', sceneId: f.a.id, id: f.one.id, patch: { position: { x: 4.2, y: 0, z: 3.2 } } }], 'player');
  assert.equal(moved.scenes[0].figures[0].name, 'GM rename'); assert.equal(moved.scenes[0].figures[0].position.x, 4.5);
  assert.equal(f.one.position.x, .5);
});
test('server rejects role escalation, hidden edits, hidden asset reference injection and malformed batches atomically', () => {
  const f = fixture();
  for (const op of [
    { scope: 'project', patch: { activeId: f.b.id } },
    { scope: 'figure', sceneId: f.a.id, id: f.secret.id, patch: { visible: true } },
    { scope: 'figure', sceneId: f.a.id, id: f.one.id, patch: { visible: false } },
    { scope: 'figure', sceneId: f.a.id, id: f.one.id, patch: { id: 'replacement' } },
    { scope: 'figure', sceneId: f.a.id, id: f.one.id, patch: { base: { textureId: 'secret-file' } } },
    { scope: 'figure', sceneId: f.a.id, id: f.one.id, patch: { scale: -10 } },
  ]) assert.throws(() => updateProject(f.project, [op], 'player'));
  assert.equal(f.one.name, 'Shared');
  assert.throws(() => safeJSON(JSON.parse('{"__proto__":{"polluted":true}}')));
  assert.equal({}.polluted, undefined);
});
test('player metadata writes preserve hidden GM namespaces and cannot modify their contents', () => {
  const f = fixture();
  const op = { scope: 'figure', sceneId: f.a.id, id: f.one.id, patch: { extensionData: { 'org.test.everyone': { hp: 3 } } } };
  const result = updateProject(f.project, [op], 'player');
  assert.equal(result.scenes[0].figures[0].extensionData['org.test.gm'].secret, 10);
  assert.equal(result.scenes[0].figures[0].extensionData['org.test.everyone'].hp, 3);
  op.patch.extensionData['org.test.gm'] = { secret: 0 };
  assert.throws(() => updateProject(f.project, [op], 'player'));
  assert.throws(() => validateProject({ ...f.project, activeId: 'missing' }));
});
