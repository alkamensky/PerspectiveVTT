import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { prepareModel, isModelFile, isMapImage } from '../src/importers/models.js';

// GLTFExporter uses the browser FileReader API; this adapter reads Node Blobs.
globalThis.FileReader = class {
  readAsArrayBuffer(blob) { blob.arrayBuffer().then(result => { this.result = result; this.onloadend?.(); }); }
  readAsDataURL(blob) { blob.arrayBuffer().then(result => { this.result = 'data:' + blob.type + ';base64,' + Buffer.from(result).toString('base64'); this.onloadend?.(); }); }
};

test('GLB passes through unchanged and supported file types are classified', async () => {
  const file = new File(['binary'], 'Robot.GLB');
  assert.equal((await prepareModel(file)).file, file);
  assert.equal(isModelFile({ name: 'Robot.FBX' }), true);
  assert.equal(isModelFile({ name: 'model.obj' }), false);
  assert.equal(isMapImage({ name: 'Map.WEBP' }), true);
});

test('real binary FBX is converted to a self-contained GLB preserving morph geometry', async () => {
  const bytes = await readFile(new URL('fixtures/morph-test.fbx', import.meta.url));
  const result = await prepareModel(new File([bytes], 'morph.fbx'));
  assert.equal(result.metadata.sourceName, 'morph.fbx');
  assert.equal(result.metadata.sourceFormat, 'FBX');
  assert.equal(result.file.name, 'morph.glb');
  const buffer = await result.file.arrayBuffer();
  const view = new DataView(buffer);
  assert.equal(view.getUint32(0, true), 0x46546c67);
  const gltf = JSON.parse(new TextDecoder().decode(buffer.slice(20, 20 + view.getUint32(12, true))));
  assert.ok(gltf.meshes.length);
  assert.ok(gltf.meshes[0].primitives[0].targets.length);
  assert.equal(gltf.buffers[0].uri, undefined);
});

test('invalid FBX fails instead of saving an empty model', async () => {
  await assert.rejects(prepareModel(new File(['invalid'], 'broken.fbx')));
});
