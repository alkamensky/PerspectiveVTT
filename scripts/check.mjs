import { readdir, readFile, access } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const worker = spawnSync(process.execPath, [fileURLToPath(new URL('scripts/build-model-worker.mjs', root)), '--check'], { encoding: 'utf8' });
if (worker.status !== 0) throw new Error(worker.stderr || 'Model worker check failed');
const modules = (await readdir(new URL('src/', root), { recursive: true }))
  .filter(file => file.endsWith('.js')).map(file => new URL('src/' + file.replaceAll('\\', '/'), root));
const infrastructure = (await Promise.all(['server/', 'scripts/', 'desktop/'].map(async directory =>
  (await readdir(new URL(directory, root), { recursive: true })).filter(file => /\.(mjs|cjs)$/.test(file)).map(file => new URL(directory + file.replaceAll('\\', '/'), root))
))).flat();
const extensionFiles = ['sdk/hollowtable.js', 'examples/extensions/initiative/hollowtable.js', 'examples/extensions/initiative/app.js'].map(path => new URL(path, root));
const files = [...modules, new URL('server.mjs', root), new URL('room-server.mjs', root), ...infrastructure, ...extensionFiles];

for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', fileURLToPath(file)], { encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr || `Syntax check failed: ${file}`);
  const source = await readFile(file, 'utf8');
  for (const match of source.matchAll(/^import\s.*?\sfrom\s+['"](\.[^'"]+)['"]/gm)) {
    await access(new URL(match[1], file));
  }
}
console.log(`Checked syntax and relative imports in ${files.length} files.`);
const kit = spawnSync(process.execPath, [fileURLToPath(new URL('scripts/pack-scene-kit.mjs', root)), '--check'], { encoding: 'utf8' });
if (kit.status !== 0) throw new Error(kit.stderr || 'Scene kit check failed');
if (await readFile(new URL('sdk/hollowtable.js', root), 'utf8') !== await readFile(new URL('examples/extensions/initiative/hollowtable.js', root), 'utf8')) throw new Error('Refresh the portable example SDK from sdk/hollowtable.js.');
