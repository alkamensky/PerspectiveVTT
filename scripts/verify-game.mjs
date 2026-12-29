import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { posix } from 'node:path';

const root = new URL('../', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('.github/portable-0.14.2.sha256.json', root), 'utf8'));
assert.equal(Object.keys(manifest).length, 1351, 'Incomplete canonical 0.14.2 manifest');
assert.ok(manifest['PerspectiveVTT.exe'] && manifest['resources/app/package.json']);
const recorder = 'desktop/recorder/Replika.exe';
const recorderBytes = await readFile(new URL(recorder, root));
assert.equal(manifest['resources/app/' + recorder], createHash('sha256').update(recorderBytes).digest('hex'),
  'Rebuild the game with the current Replika executable');
for (const [path, hash] of Object.entries(manifest)) {
  assert.ok(path && !path.startsWith('/') && !path.includes('\\') && !path.includes(':') && !path.split('/').includes('..'), `Unsafe manifest path: ${path}`);
  assert.match(hash, /^[a-f0-9]{64}$/, `Invalid hash for ${path}`);
}
async function listFiles(directory, prefix = '') {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = prefix + entry.name;
    if (entry.isDirectory()) files.push(...await listFiles(new URL(entry.name + '/', directory), path + '/'));
    else { assert.ok(entry.isFile(), `Unexpected link or special file: ${path}`); files.push(path); }
  }
  return files;
}
assert.deepEqual((await listFiles(new URL('game/', root))).sort(), Object.keys(manifest).sort(), 'Portable folder has extra or missing files');
// Readers use these guides both on GitHub and from a portable installation.
// Check the targets in the shipped manifest, including case on Windows.
for (const guide of ['README.md', 'docs/guide.md', 'docs/modules.md']) {
  const file = 'resources/app/' + guide;
  assert.ok(manifest[file], `Missing portable guide: ${guide}`);
  const source = await readFile(new URL(guide, root), 'utf8');
  for (const [, target] of source.matchAll(/\]\(([^\s)#]+)(?:#[^)]*)?\)/g)) {
    if (/^https?:\/\//i.test(target)) continue;
    const relative = posix.join(posix.dirname(file), decodeURIComponent(target));
    assert.ok(relative.startsWith('resources/app/') && manifest[relative],
      `Missing portable link in ${guide}: ${target}`);
  }
}
for (const [path, expected] of Object.entries(manifest)) {
  const bytes = await readFile(new URL('game/' + path, root));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), expected, `Portable file differs: ${path}`);
  const prefix = 'resources/app/';
  if (path === prefix + 'sdk/scene-kit.zip') assert.deepEqual(bytes, await readFile(new URL('sdk/scene-kit.zip', root)));
  if (path.startsWith(prefix + 'docs/images/')) assert.deepEqual(bytes, await readFile(new URL(path.slice(prefix.length), root)));
  if (path.startsWith(prefix) && !path.startsWith(prefix + 'node_modules/') && path.endsWith('.md')) {
    const source = await readFile(new URL(path.slice(prefix.length), root), 'utf8');
    assert.equal(source.replaceAll('\r\n', '\n'), bytes.toString('utf8').replaceAll('\r\n', '\n'), `Documentation differs: ${path}`);
  }
  if (path.startsWith(prefix) && !path.startsWith(prefix + 'node_modules/') && /\.(?:mjs|cjs|js|css|html|ps1)$/.test(path)) {
    const source = await readFile(new URL(path.slice(prefix.length), root));
    assert.equal(source.toString('utf8').replaceAll('\r\n', '\n'), bytes.toString('utf8').replaceAll('\r\n', '\n'), `Source and game differ: ${path}`);
  }
}
const sourcePackage = JSON.parse(await readFile(new URL('package.json', root), 'utf8'));
const gamePackage = JSON.parse(await readFile(new URL('game/resources/app/package.json', root), 'utf8'));
assert.equal(sourcePackage.version, gamePackage.version, 'Source and game versions differ');
console.log(`Verified ${Object.keys(manifest).length} portable files, matching source code and version ${gamePackage.version}.`);
