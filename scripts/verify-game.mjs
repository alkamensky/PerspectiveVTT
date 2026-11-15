import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const root = new URL('../', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('.github/portable-0.10.0.sha256.json', root), 'utf8'));
for (const [path, expected] of Object.entries(manifest)) {
  const bytes = await readFile(new URL('game/' + path, root));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), expected, `Portable file differs: ${path}`);
  const prefix = 'resources/app/';
  if (path.startsWith(prefix) && !path.startsWith(prefix + 'node_modules/') && /\.(?:mjs|cjs|js|css|html|ps1)$/.test(path)) {
    const source = await readFile(new URL(path.slice(prefix.length), root));
    assert.equal(source.toString('utf8').replaceAll('\r\n', '\n'), bytes.toString('utf8').replaceAll('\r\n', '\n'), `Source and game differ: ${path}`);
  }
}
const sourcePackage = JSON.parse(await readFile(new URL('package.json', root), 'utf8'));
const gamePackage = JSON.parse(await readFile(new URL('game/resources/app/package.json', root), 'utf8'));
assert.equal(sourcePackage.version, gamePackage.version, 'Source and game versions differ');
console.log(`Verified ${Object.keys(manifest).length} portable files, matching source code and version ${gamePackage.version}.`);
