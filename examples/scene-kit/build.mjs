import { build } from 'vite';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { zipSync } from 'fflate';

const targets = process.argv.slice(2);
await mkdir('dist', { recursive: true });
for (const folder of targets.length ? targets : ['2d', '3d']) {
  if (!/^[\w-]+$/.test(folder)) throw new Error('Укажи имя папки сцены.');
  const meta = await readFile(folder + '/scene.json');
  const { entry, dimension, title, sdkVersion } = JSON.parse(meta);
  if (!title || sdkVersion !== 1 || !['2d', '3d'].includes(dimension) || entry !== 'scene.js') throw new Error('Проверь scene.json');
  const result = await build({
    publicDir: false,
    build: {
      write: false,
      lib: { entry: folder + '/main.js', formats: ['iife'], name: 'Scene', fileName: () => entry },
      rollupOptions: { output: { inlineDynamicImports: true } }
    }
  });
  const { output } = [result].flat()[0];
  if (output.length !== 1 || output[0].type !== 'chunk') throw new Error('Ожидается один JS. Подключай стили через ?inline.');
  const files = { 'scene.json': meta, [entry]: new TextEncoder().encode(output[0].code) };
  if (output[0].modules && Object.keys(output[0].modules).some(path => path.includes('/three/'))) {
    files['licenses/three.txt'] = await readFile('node_modules/three/LICENSE');
  }
  const root = folder + '/media';
  for (const dirent of await readdir(root, { recursive: true, withFileTypes: true }).catch(e => {
    if (e.code === 'ENOENT') return [];
    throw e;
  })) {
    if (!dirent.isFile() || dirent.name.startsWith('.')) continue;
    const path = (dirent.parentPath + '/' + dirent.name).replaceAll('\\', '/');
    files[path.slice(folder.length + 1)] = await readFile(path);
  }
  const target = 'dist/' + folder + '.zip';
  await writeFile(target, zipSync(files, { level: 6 }));
  console.log(title, '→', target);
}
