// The archive belongs to this browser profile and origin, independently of
// the temporary player token and the project sent over the room connection.
async function transaction(mode, run) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('perspectivevtt-archive', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('shots', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('shots', mode);
      tx.onabort = () => reject(tx.error || new Error('Запись прервана.'));
      const result = run(tx.objectStore('shots'));
      // A successful request alone doesn't guarantee that the transaction committed.
      tx.oncomplete = () => resolve(result?.result);
    });
  } finally { db.close(); }
}

export async function listShots() {
  const shots = await transaction('readonly', store => store.getAll());
  return shots.sort((a, b) => b.created - a.created);
}

export function removeShot(id) {
  return transaction('readwrite', store => store.delete(id));
}

export async function saveShot(title, image) {
  // randomUUID is unavailable on LAN HTTP origins.
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
  return transaction('readwrite', store => store.add({ id, title, created: Date.now(), image }));
}

// A length-prefixed UTF-8 index followed by the PNG blobs. Blob slices keep
// large images out of JS strings during both export and import.
export function backup(shots) {
  const entries = shots.map(({ id, title, created, image }) => ({ id, title, created, size: image.size }));
  const index = new TextEncoder().encode(JSON.stringify({ format: 'pvtt-archive-1', entries }));
  const length = new DataView(new ArrayBuffer(4));
  length.setUint32(0, index.length);
  return new Blob([length, index, ...shots.map(shot => shot.image)], { type: 'application/octet-stream' });
}

export async function readBackup(file) {
  const invalid = new Error('Файл архива повреждён или имеет другой формат.');
  if (file.size < 4) throw invalid;
  const length = new DataView(await file.slice(0, 4).arrayBuffer()).getUint32(0);
  let offset = 4 + length;
  if (offset > file.size || length > 16 * 1024 * 1024) throw invalid;
  let index;
  try { index = JSON.parse(await file.slice(4, offset).text()); } catch { throw invalid; }
  if (index?.format !== 'pvtt-archive-1' || !Array.isArray(index.entries)) throw invalid;
  const shots = [], ids = new Set();
  for (const entry of index.entries) {
    const { id, title, created, size } = entry || {};
    if (typeof id !== 'string' || !/^[0-9a-f]{32}$/.test(id) || ids.has(id) ||
        typeof title !== 'string' || !title.trim() || title.length > 100 ||
        !Number.isSafeInteger(created) || created <= 0 || !Number.isFinite(new Date(created).getTime()) ||
        !Number.isSafeInteger(size) || size < 24 || size > file.size - offset) throw invalid;
    const image = file.slice(offset, offset + size, 'image/png');
    const header = new DataView(await image.slice(0, 24).arrayBuffer());
    if (header.getUint32(0) !== 0x89504e47 || header.getUint32(4) !== 0x0d0a1a0a ||
        header.getUint32(12) !== 0x49484452 || header.getUint32(16) * header.getUint32(20) > 64e6) throw invalid;
    shots.push({ id, title, created, image });
    ids.add(id); offset += size;
  }
  if (offset !== file.size) throw invalid;
  return shots;
}

export async function restore(file, signal) {
  const shots = await readBackup(file);
  // Validate all images before the single atomic write. Reimport skips existing IDs.
  for (const shot of shots) {
    signal.throwIfAborted();
    const bitmap = await createImageBitmap(shot.image);
    bitmap.close();
  }
  signal.throwIfAborted();
  let added = 0;
  await transaction('readwrite', store => {
    for (const shot of shots) {
      const request = store.getKey(shot.id);
      request.onsuccess = () => {
        if (request.result === undefined) { store.add(shot); added++; }
      };
    }
  });
  return added;
}
