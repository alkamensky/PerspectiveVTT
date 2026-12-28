// Map copies keep the original pixel dimensions. Avoid decoding animated,
// high-bit-depth or unusually large images into a single 8-bit canvas.
async function supportedPNG(blob) {
  const header = new DataView(await blob.slice(0, 1024 * 1024).arrayBuffer());
  if (header.byteLength < 33 || header.getUint32(0) !== 0x89504e47 || header.getUint32(4) !== 0x0d0a1a0a) return false;
  const width = header.getUint32(16), height = header.getUint32(20);
  if (width > 16383 || height > 16383 || width * height > 32 * 1024 ** 2 || header.getUint8(24) > 8) return false;
  for (let offset = 8; offset + 8 <= header.byteLength; offset += 12 + header.getUint32(offset)) {
    const type = header.getUint32(offset + 4);
    if (type === 0x6163544c) return false; // acTL
    if (type === 0x49444154) return true; // IDAT
  }
  return false;
}

// Quality 1 is encoder-dependent. Verify the decoded copy in strips so a
// 6000×4000 map doesn't require two additional full-size pixel arrays.
function samePixels(source, copy) {
  const { width, height } = copy;
  const strip = new OffscreenCanvas(width, 96).getContext('2d', { willReadFrequently: true });
  strip.globalCompositeOperation = 'copy';
  for (let y = 0; y < height; y += 96) {
    const rows = Math.min(96, height - y);
    strip.drawImage(copy, 0, y, width, rows, 0, 0, width, rows);
    const before = new Uint32Array(source.getImageData(0, y, width, rows).data.buffer);
    const after = new Uint32Array(strip.getImageData(0, 0, width, rows).data.buffer);
    for (let i = 0; i < before.length; i++) if (before[i] !== after[i]) return false;
  }
  return true;
}

async function encode(blob, mode) {
  if (!await supportedPNG(blob)) return null;
  const bitmap = await createImageBitmap(blob);
  const { width, height } = bitmap;
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  try { context.drawImage(bitmap, 0, 0); } finally { bitmap.close(); }
  const copy = await canvas.convertToBlob({ type: 'image/webp', quality: mode === 'quality' ? .96 : 1 });
  if (copy.type !== 'image/webp' || copy.size >= blob.size) return null;
  const decoded = await createImageBitmap(copy);
  try {
    if (decoded.width !== width || decoded.height !== height) return null;
    if (mode === 'lossless' && !samePixels(context, decoded)) return null;
    return copy;
  } finally { decoded.close(); }
}

self.onmessage = async ({ data }) => {
  try { self.postMessage(await encode(data.blob, data.mapMode)); }
  catch { self.postMessage(null); }
};
