// Read the directory first. Never extract paths to disk, follow links or
// allocate more than the declared (and capped) uncompressed size.
const MiB = 1024 * 1024;
const types = new Map(Object.entries({
  js: 'text/javascript', json: 'application/json', css: 'text/css', txt: 'text/plain',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif',
  svg: 'image/svg+xml', gif: 'image/gif', glb: 'model/gltf-binary', gltf: 'model/gltf+json',
  bin: 'application/octet-stream', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf',
  ogg: 'audio/ogg', mp3: 'audio/mpeg', wav: 'audio/wav', webm: 'video/webm', mp4: 'video/mp4',
}));
const utf8 = new TextDecoder('utf-8', { fatal: true });
const table = Uint32Array.from({ length: 256 }, (_, x) => {
  for (let i = 0; i < 8; i++) x = (x >>> 1) ^ ((x & 1) ? 0xedb88320 : 0);
  return x;
});
function check(ok, message = 'Повреждён ZIP или формат не поддерживается.') {
  if (!ok) throw new Error(message);
}
function directory(bytes) {
  const view = new DataView(bytes.buffer);
  const u16 = i => view.getUint16(i, true), u32 = i => view.getUint32(i, true);
  let end = bytes.length - 22;
  while (end >= Math.max(0, bytes.length - 65557) && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== bytes.length)) end--;
  check(end >= Math.max(0, bytes.length - 65557) && !u32(end + 4) && u16(end + 8) === u16(end + 10));
  const count = u16(end + 10), start = u32(end + 16);
  check(count && count <= 512 && start + u32(end + 12) === end, 'Проверь ZIP. Допустимо до 512 записей.');
  const entries = [], paths = new Set();
  let at = start, total = 0;
  for (let i = 0; i < count; i++) {
    check(at + 46 <= end && u32(at) === 0x02014b50);
    const flags = u16(at + 8), method = u16(at + 10), crc = u32(at + 16);
    const packed = u32(at + 20), size = u32(at + 24), length = u16(at + 28), local = u32(at + 42);
    total += size;
    check(size <= 64 * MiB && total <= 128 * MiB, 'Лимит после распаковки — 128 МБ, один файл до 64 МБ.');
    check(!(flags & ~0x80e) && (method === 0 || method === 8) && !u16(at + 34) && (u16(at + 40) & 0xf000) !== 0xa000);
    const path = utf8.decode(bytes.subarray(at + 46, at + 46 + length));
    at += 46 + length + u16(at + 30) + u16(at + 32);
    check(length <= 480 && !/[\\:\x00-\x1f?#]/.test(path) && path.replace(/\/$/, '').split('/').every(part =>
      part && part !== '.' && part !== '..' && part !== 'node_modules'), 'Недопустимый путь в архиве. Собери проект перед импортом.');
    const key = path.normalize('NFC').toLowerCase();
    check(!paths.has(key), 'В ZIP повторяется имя файла.');
    paths.add(key);
    check(local + 30 <= start && u32(local) === 0x04034b50 && u16(local + 6) === flags && u16(local + 8) === method);
    const data = local + 30 + u16(local + 26) + u16(local + 28);
    check(data + packed <= start && utf8.decode(bytes.subarray(local + 30, local + 30 + u16(local + 26))) === path);
    if (path.endsWith('/')) { check(!size); continue; }
    const type = types.get(key.split('.').pop());
    check(type, 'Тип файла не поддерживается — ' + path);
    entries.push({ path, type, crc, method, size, bytes: bytes.subarray(data, data + packed) });
  }
  check(at === end);
  return entries;
}

async function unpack(entry) {
  let data = entry.bytes;
  if (entry.method === 8) {
    data = new Uint8Array(entry.size);
    let offset = 0;
    const stream = new Blob([entry.bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    for await (const chunk of stream) {
      check(offset + chunk.length <= data.length, 'Неверный размер файла в ZIP.');
      data.set(chunk, offset);
      offset += chunk.length;
    }
    check(offset === data.length);
  }
  check(data.length === entry.size);
  let crc = -1;
  for (let i = 0; i < data.length; i++) crc = (crc >>> 8) ^ table[(crc ^ data[i]) & 255];
  check((~crc >>> 0) === entry.crc, 'Не совпадает CRC файла ' + entry.path);
  return new Blob([data], { type: entry.type });
}

export async function readScenePackage(blob) {
  check(blob?.size > 0 && blob.size <= 64 * MiB, 'Выбери ZIP до 64 МБ.');
  const entries = directory(new Uint8Array(await blob.arrayBuffer()));
  const manifests = entries.filter(item => /(^|\/)scene\.json$/.test(item.path));
  check(manifests.length === 1, 'Нужен один scene.json. Выбери собранный ZIP сцены из dist.');
  const meta = manifests[0], prefix = meta.path.slice(0, -'scene.json'.length);
  check(meta.size <= 16384 && entries.every(e => e.path.startsWith(prefix)), 'Проверь папку сцены и размер scene.json.');
  const file = await unpack(meta);
  let m;
  try { m = JSON.parse(await file.text()); } catch { throw new Error('В scene.json ошибка JSON.'); }
  check(m?.sdkVersion === 1, 'Поддерживается Scene SDK версии 1.');
  check(typeof m.title === 'string' && m.title.trim().length && m.title.length <= 80, 'Укажи название сцены в title, до 80 символов.');
  check(['2d', '3d'].includes(m.dimension), 'В dimension укажи 2d или 3d.');
  check(typeof m.entry === 'string' && m.entry.endsWith('.js') && entries.some(e => e.path === prefix + m.entry && e.size > 0), 'В ZIP нет файла JavaScript, указанного в entry.');
  const files = new Map();
  for (const e of entries) if (e !== meta) files.set(e.path.slice(prefix.length), await unpack(e));
  return { manifest: { title: m.title.trim(), dimension: m.dimension, entry: m.entry, sdkVersion: 1 }, files };
}
