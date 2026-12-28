const MiB = 1024 ** 2;
const isModel = a => ['figure', 'prop', 'map'].includes(a?.kind) && /\.glb$/i.test(a.name);
export const modelLimit = kind => (kind === 'map' ? 24 : 8) * MiB;
const byteSize = a => a.bytes?.byteLength ?? a.blob?.size ?? a.size;
export const needsCopy = a => isModel(a) && !a.delivery && byteSize(a) > MiB;

// One memory-heavy job at a time, independent of the two room upload slots.
// Terminating the worker also releases its WASM heap after a large model.
function runWorker({ blob, bytes, kind }, mapMode) {
  return new Promise(resolve => {
    const worker = new Worker(new URL(mapMode ? './map-worker.js' : './model-worker.js', import.meta.url), { type: 'module' });
    const timer = setTimeout(() => finish(null), 90000);
    function finish(value) { clearTimeout(timer); worker.terminate(); resolve(value); }
    worker.onmessage = event => finish(event.data);
    worker.onerror = worker.onmessageerror = () => finish(null);
    // Transfer large buffers instead of retaining a second copy in Chromium.
    // Small buffers remain available for the within-budget fallback.
    worker.postMessage({ blob, bytes, kind, mapMode }, bytes?.byteLength > modelLimit(kind) ? [bytes] : []);
  });
}

// Only the local library owner runs this code. Cached derivatives never appear
// as library assets or overwrite the user's files. Players use RoomStorage.
let tail = Promise.resolve();
function enqueue(work) {
  const task = tail.then(work);
  tail = task.catch(() => {});
  return task;
}

// Only the GM's room upload changes. Backgrounds and tiles share kind "image".
export async function deliverMap(asset, mode, encode = runWorker) {
  const { blob, name } = asset;
  if (asset.kind === 'image' && /\.png$/i.test(name) && blob?.size >= 256 * 1024 &&
      (mode === 'lossless' || mode === 'quality')) {
    try {
      const copy = await enqueue(() => encode(asset, mode));
      if (copy?.type === 'image/webp' && copy.size && copy.size < blob.size) {
        return { blob: copy, name: name.replace(/\.png$/i, '.webp') };
      }
    } catch { /* Missing worker support or a failed encode leaves the PNG usable. */ }
  }
  return { blob };
}

const pending = new Map();
const keyFor = asset => isModel(asset) && /^[a-f0-9]{64}$/.test(asset.hash) ?
  '/room-model-v1/' + (asset.kind === 'map' ? 'map/' : 'figure/') + asset.hash : null;

export async function savedModel(asset) {
  const key = keyFor(asset);
  if (!key) return null;
  try {
    const response = await (await caches.open('perspective-room-models')).match(key);
    if (!response) return null;
    const sourceSize = Number(response.headers.get('X-Source-Size'));
    const blob = await response.blob();
    if (blob.size && blob.size < sourceSize && blob.size <= modelLimit(asset.kind)) return { blob, sourceSize, delivery: 'compact' };
  } catch { /* Local storage may be disabled. */ }
  return null;
}

function prepare(asset) {
  const key = keyFor(asset);
  if (key && pending.has(key)) return pending.get(key);
  const task = enqueue(async () => {
    const saved = await savedModel(asset);
    if (saved) return saved.blob;
    const sourceSize = byteSize(asset);
    const blob = await runWorker(asset);
    if (key && blob?.size && blob.size < sourceSize && blob.size <= modelLimit(asset.kind)) {
      try {
        const cache = await caches.open('perspective-room-models');
        await cache.put(key, new Response(blob, { headers: { 'X-Source-Size': String(sourceSize) } }));
        const keys = await cache.keys();
        for (const old of keys.slice(0, Math.max(0, keys.length - 96))) await cache.delete(old);
      } catch { /* Quota errors must not block a live game. */ }
    }
    return blob;
  });
  if (key) pending.set(key, task);
  if (key) tail.then(() => pending.delete(key));
  return task;
}

export async function deliverModel(asset, originals = false, reduce = prepare) {
  const { kind } = asset;
  const original = () => asset.blob ?? new Blob([asset.bytes], { type: 'model/gltf-binary' });
  if (!isModel(asset)) return { blob: original() };
  const sourceSize = byteSize(asset);
  if (originals || !needsCopy(asset)) return { blob: original(), sourceSize, delivery: 'original' };
  let reduced;
  try { reduced = await reduce(asset); } catch { /* Fall back only within the transfer limit. */ }
  if (reduced?.size && reduced.size < sourceSize && reduced.size <= modelLimit(kind)) {
    return { blob: reduced, sourceSize, delivery: 'compact' };
  }
  if (sourceSize <= modelLimit(kind)) return { blob: original(), sourceSize, delivery: 'original' };
  return { blob: new Blob(), sourceSize, delivery: 'placeholder' };
}
