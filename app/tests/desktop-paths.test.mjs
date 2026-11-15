import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { desktopDataPaths } from '../desktop/paths.mjs';

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'perspective-desktop-'));
  t.after(async () => {
    assert.ok(resolve(directory).startsWith(resolve(tmpdir()) + sep));
    await rm(directory, { recursive: true, force: true });
  });
  return directory;
}

test('desktop reuses the legacy disk library and rooms without copying into the installation', async t => {
  const root = await fixture(t);
  await mkdir(join(root, 'assets', 'HOLLOWTABLE'), { recursive: true });
  await mkdir(join(root, 'rooms'));
  await writeFile(join(root, 'assets', 'HOLLOWTABLE', 'project.json'), '{}');
  await writeFile(join(root, 'rooms', 'host-key.txt'), 'existing');
  const distribution = join(root, 'app', 'release', '0.6.0', 'win-unpacked');
  const paths = await desktopDataPaths({ appRoot: join(distribution, 'resources', 'app'), executable: join(distribution, 'PerspectiveVTT.exe'), userData: join(root, 'profile'), env: {} });
  assert.equal(paths.assets, join(root, 'assets'));
  assert.equal(paths.rooms, join(root, 'rooms'));
});

test('new desktop installations keep data outside application files and explicit paths override discovery', async t => {
  const root = await fixture(t);
  const options = { appRoot: join(root, 'installation'), executable: join(root, 'installation', 'app.exe'), userData: join(root, 'profile'), env: {} };
  const fresh = await desktopDataPaths(options);
  assert.equal(fresh.assets, join(root, 'profile', 'data', 'assets'));
  assert.equal(fresh.rooms, join(root, 'profile', 'data', 'rooms'));
  const saved = await desktopDataPaths({ ...options, settings: { libraryPath: join(root, 'saved'), roomsPath: join(root, 'saved-rooms') } });
  assert.equal(saved.assets, join(root, 'saved'));
  const explicit = await desktopDataPaths({ ...options, settings: { libraryPath: join(root, 'saved') }, env: { HOLLOWTABLE_ASSETS: join(root, 'override'), HOLLOWTABLE_ROOMS: join(root, 'override-rooms') } });
  assert.equal(explicit.assets, join(root, 'override'));
  assert.equal(explicit.rooms, join(root, 'override-rooms'));
});
