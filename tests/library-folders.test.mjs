import test from 'node:test';
import assert from 'node:assert/strict';
import { createFolder, foldersFor, moveToFolder, folderOf, removeFolder } from '../src/core/libraryFolders.js';

test('virtual folders preserve memberships across JSON save and isolate categories', () => {
  const project = { version: 1, scenes: [{ id: 'scene' }] };
  const folder = createFolder(project, 'scenes', 'Лансер');
  const maps = createFolder(project, 'maps', 'Лансер');
  moveToFolder(project, 'scenes', 'scene', folder.id);
  assert.throws(() => moveToFolder(project, 'scenes', 'scene', maps.id));
  const restored = JSON.parse(JSON.stringify(project));
  assert.equal(folderOf(restored, 'scenes', 'scene'), folder.id);
  assert.equal(folderOf(restored, 'maps', 'scene'), null);
  assert.deepEqual(foldersFor(restored, 'maps'), [maps]);
  removeFolder(restored, 'scenes', folder.id);
  assert.equal(folderOf(restored, 'scenes', 'scene'), null);
  assert.equal(restored.scenes.length, 1);
  assert.equal(foldersFor(restored, 'maps').length, 1);
});

test('old projects need no migration and removing membership returns asset to category root', () => {
  const project = {};
  assert.equal(folderOf(project, 'props', 'asset'), null);
  assert.deepEqual(foldersFor(project, 'props'), []);
  assert.throws(() => createFolder(project, 'invalid', 'name'));
  assert.throws(() => createFolder(project, 'props', '  '));
  const folder = createFolder(project, 'props', 'Декорации');
  moveToFolder(project, 'props', 'asset', folder.id);
  moveToFolder(project, 'props', 'asset', null);
  assert.equal(folderOf(project, 'props', 'asset'), null);
});
