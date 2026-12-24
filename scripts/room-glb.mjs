import { Logger, WebIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTTextureWebP } from '@gltf-transform/extensions';
import { join, quantize, simplifyPrimitive, weldPrimitive } from '@gltf-transform/functions';
import { MeshoptDecoder } from 'meshoptimizer/decoder';
import { MeshoptSimplifier } from 'meshoptimizer/simplifier';

const logger = new Logger(Logger.Verbosity.SILENT);
const io = new WebIO().setLogger(logger).registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });

async function resizeTextures(doc, map) {
  const textures = doc.getRoot().listTextures();
  const edge = Math.min(map ? 1536 : 768, Math.round(Math.sqrt((map ? 8 : 2) * 1024 ** 2 / textures.length)));
  for (const texture of textures) {
    const bytes = texture.getImage(), type = texture.getMimeType();
    if (!bytes || !['image/png', 'image/jpeg', 'image/webp'].includes(type)) continue;
    const size = texture.getSize();
    if (size && Math.max(...size) <= edge && bytes.length < 65536) continue;
    // Decode one texture at a time. Pixel data is never posted to the renderer.
    const bitmap = await createImageBitmap(new Blob([bytes], { type }), { colorSpaceConversion: 'none' });
    try {
      const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
      const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const encoded = await canvas.convertToBlob({ type: 'image/webp', quality: .85 });
      if (encoded.size >= bytes.length && scale === 1) continue;
      if (encoded.type === 'image/webp') doc.createExtension(EXTTextureWebP).setRequired(true);
      texture.setImage(new Uint8Array(await encoded.arrayBuffer())).setMimeType(encoded.type);
    } finally { bitmap.close(); }
  }
}

function simplifyMeshes(root, map) {
  const triangles = root.listMeshes().flatMap(mesh => mesh.listPrimitives()).filter(p => p.getMode() === 4);
  const count = p => (p.getIndices() || p.getAttribute('POSITION')).getCount();
  const total = triangles.reduce((sum, p) => sum + count(p), 0);
  const ratio = Math.min(1, (map ? 120000 : 24000) * 3 / total);
  for (const prim of triangles) {
    if (!prim.getIndices() || count(prim) > 3000) weldPrimitive(prim);
    const indices = count(prim);
    if (ratio === 1 || indices < 300) continue;
    // Keep small components. For terrain, pin borders between adjacent chunks.
    const target = Math.max(96, Math.floor(indices * ratio / 3) * 3);
    const options = { simplifier: MeshoptSimplifier, ratio: target / indices, error: .01, lockBorder: map };
    simplifyPrimitive(prim, options);
    // Hard edges on static, untextured models may split every face. Allow
    // collapses across those splits only when the first pass made little progress.
    if (!map && !root.listTextures().length && !root.listSkins().length && !prim.listTargets().length && count(prim) > target * 2) {
      const simplified = { simplify: (i, p, stride, to, error) =>
        MeshoptSimplifier.simplify(i, p, stride, to, error, ['Permissive', 'Prune']) };
      simplifyPrimitive(prim, { ...options, simplifier: simplified, ratio: target / count(prim) });
    }
  }
}

export async function reduceGLB(bytes, kind) {
  await Promise.all([MeshoptDecoder.ready, MeshoptSimplifier.ready]);
  const input = await io.binaryToJSON(bytes);
  const supported = new Set(ALL_EXTENSIONS.map(e => e.EXTENSION_NAME));
  if (input.json.extensionsUsed?.some(name => !supported.has(name))) throw new Error('Unsupported extension');
  const doc = await io.readJSON(input);
  doc.setLogger(logger);
  const root = doc.getRoot(), map = kind === 'map';
  const geometry = root.listMeshes().length;
  // Decoded buffers are written as ordinary GLB. Players need no external decoder.
  for (const ext of root.listExtensionsUsed()) if (ext.extensionName === 'EXT_meshopt_compression') ext.dispose();
  if (geometry > 32 && !root.listSkins().length && !root.listAnimations().length) {
    await doc.transform(join());
  }
  simplifyMeshes(root, map);
  await doc.transform(quantize({
    pattern: /^(NORMAL|TANGENT|COLOR_|TEXCOORD_|WEIGHTS_)/, quantizeNormal: 8, quantizeTexcoord: 14,
  }));
  await resizeTextures(doc, map);
  if (!geometry || !root.listMeshes().length) throw new Error('No geometry');
  return io.writeBinary(doc);
}

if (typeof self !== 'undefined') self.onmessage = async ({ data: { blob, bytes: buffer, kind } }) => {
  try {
    const bytes = await reduceGLB(new Uint8Array(buffer ?? await blob.arrayBuffer()), kind);
    self.postMessage(new Blob([bytes], { type: 'model/gltf-binary' }));
  } catch {
    self.postMessage(null);
  }
};
