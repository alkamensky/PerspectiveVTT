import { readFile, writeFile } from 'node:fs/promises';
import { zipSync, strToU8 } from '../node_modules/three/examples/jsm/libs/fflate.module.js';

const root = new URL('../', import.meta.url);
// The distributable starter contains only these sources, never local builds,
// environment files, node_modules or an author's other projects.
const paths = [
  'README.md', 'package.json', 'package-lock.json', '.gitignore', 'jsconfig.json',
  'index.html', 'preview.js', 'pvtt.d.ts', 'build.mjs', 'game.js',
  '2d/scene.json', '2d/main.js', '2d/media/compass.svg', '3d/scene.json', '3d/main.js',
];
const files = {};
for (const path of paths) {
  const text = await readFile(new URL('examples/scene-kit/' + path, root), 'utf8');
  files[path] = strToU8(text.replaceAll('\r\n', '\n'));
}
const packed = zipSync(files, { level: 6, mtime: new Date(2026, 0, 1) });
const target = new URL('sdk/scene-kit.zip', root);
if (process.argv.includes('--check')) {
  if (!(await readFile(target)).equals(packed)) throw new Error('Refresh the starter with node scripts/pack-scene-kit.mjs');
} else await writeFile(target, packed);
console.log('Scene kit:', paths.length, 'files,', packed.length, 'bytes');
