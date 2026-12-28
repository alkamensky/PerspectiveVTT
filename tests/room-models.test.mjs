import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Document, WebIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { reduceGLB } from '../scripts/room-glb.mjs';

const io = new WebIO().registerExtensions(ALL_EXTENSIONS);

test('a dense unindexed mesh gets smaller while UVs and morph targets keep matching the vertices', async () => {
  const doc = new Document(), buffer = doc.createBuffer(), n = 190;
  const xyz = new Float32Array(n * n * 18), uv = new Float32Array(n * n * 12);
  let i = 0;
  for (let x = 0; x < n; x++) for (let z = 0; z < n; z++) {
    for (const [a,b] of [[0,0],[0,1],[1,1],[0,0],[1,1],[1,0]]) {
      xyz[3*i] = x+a; xyz[3*i+2] = z+b; uv[2*i] = (x+a)/n; uv[2*i+1] = (z+b)/n; i++;
    }
  }
  const accessor = (type, array) => doc.createAccessor().setBuffer(buffer).setType(type).setArray(array);
  const target = doc.createPrimitiveTarget().setAttribute('POSITION', accessor('VEC3', new Float32Array(xyz.length)));
  const primitive = doc.createPrimitive().setAttribute('POSITION', accessor('VEC3', xyz)).setAttribute('TEXCOORD_0', accessor('VEC2', uv)).addTarget(target);
  doc.createScene().addChild(doc.createNode().setMesh(doc.createMesh().addPrimitive(primitive).setWeights([0])));
  const source = await io.writeBinary(doc);
  const before = source.slice();
  const result = await reduceGLB(source, 'figure');
  assert.deepEqual(source, before);
  assert.ok(result.length < source.length / 5);
  const mesh = (await io.readBinary(result)).getRoot().listMeshes()[0].listPrimitives()[0];
  const count = mesh.getAttribute('POSITION').getCount();
  assert.ok(mesh.getIndices().getCount() <= 3 * 30000);
  assert.equal(mesh.getAttribute('TEXCOORD_0').getCount(), count);
  assert.equal(mesh.listTargets()[0].getAttribute('POSITION').getCount(), count);
  assert.ok(mesh.getIndices().getArray().every(index => index < count));
});

test('the bundled animated GLB keeps animation names, channels and skins', async () => {
  const source = new Uint8Array(await readFile(new URL('../examples/demo-animated-robot.glb', import.meta.url)));
  const summarize = async bytes => {
    const root = (await io.readBinary(bytes)).getRoot();
    return [root.listAnimations().map(a => [a.getName(), a.listChannels().length]), root.listSkins().length];
  };
  const expected = await summarize(source);
  assert.ok(expected[0].length);
  assert.deepEqual(await summarize(await reduceGLB(source, 'figure')), expected);
});
