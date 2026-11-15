import { stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

async function isFile(path) {
  try { return (await stat(path)).isFile(); }
  catch (error) { if (['ENOENT', 'ENOTDIR'].includes(error.code)) return false; throw error; }
}

export async function findExistingLibrary(startDirectories) {
  const checked = new Set();
  for (const start of startDirectories) {
    let directory = resolve(start);
    // Recognize the source tree and portable distributions placed near an old assets folder.
    for (let level = 0; level <= 4; level++) {
      const assets = join(directory, 'assets');
      if (!checked.has(assets)) {
        checked.add(assets);
        if (await isFile(join(assets, 'project.json')) || await isFile(join(assets, 'HOLLOWTABLE', 'project.json'))) return assets;
      }
      const parent = dirname(directory);
      if (parent === directory) break;
      directory = parent;
    }
  }
  return null;
}

export async function desktopDataPaths({ appRoot, executable, userData, settings = {}, env = process.env }) {
  const storedAssets = settings.libraryPath;
  const assets = env.HOLLOWTABLE_ASSETS || storedAssets
    || await findExistingLibrary([appRoot, dirname(executable)]) || join(userData, 'data', 'assets');
  // An existing room directory belongs with an existing source/portable library.
  const nearbyRooms = join(dirname(resolve(assets)), 'rooms');
  const roomDirectory = env.HOLLOWTABLE_ROOMS || settings.roomsPath
    || (await isFile(join(nearbyRooms, 'host-key.txt')) ? nearbyRooms : join(userData, 'data', 'rooms'));
  return { assets: resolve(assets), rooms: resolve(roomDirectory) };
}
