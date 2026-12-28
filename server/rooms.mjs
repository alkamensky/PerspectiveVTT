import { createTableChannel, tableSnapshot, memberColor } from './table.mjs';
import { TableHistory } from '../src/core/undo.js';
import { createServer } from 'node:http';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile, lstat } from 'node:fs/promises';
import { resolve, join, sep, extname, relative } from 'node:path';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { WebSocketServer } from 'ws';
import { createGzip } from 'node:zlib';
import { validateProject, visibleProject, visibleMotion, updateProject } from './roomPolicy.mjs';
import { assetReferences, diffProject, isPose, safeJSON } from '../src/network/protocol.js';
import { isAvatar } from '../src/core/project.js';
import { modelLimit, needsCopy } from '../src/network/model-delivery.js';

const random = () => randomBytes(24).toString('hex');
const hash = text => createHash('sha256').update(text).digest('hex');
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const error = (message, status = 400) => Object.assign(new Error(message), { status });
async function jsonBody(req, limit = 16 * 1024 * 1024) {
  let size = 0; const chunks = [];
  for await (const chunk of req) { size += chunk.length; if (size > limit) throw error('Слишком большой запрос.', 413); chunks.push(chunk); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
function json(res, data, status = 200) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(data)); }
const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_.-]{1,128}$/.test(value) && !['.', '..', '__proto__', 'constructor', 'prototype'].includes(value);

async function serveFile(req, res, path, size, type, compressible) {
  const gzip = compressible && size >= 4096 && (req.headers['accept-encoding'] || '').split(',').some(value =>
    /^gzip(?:\s*;\s*q=(?:1(?:\.0+)?|0?\.\d*[1-9]\d*))?$/i.test(value.trim()));
  res.writeHead(200, { 'Content-Type': type, Vary: 'Accept-Encoding', ...(gzip ? { 'Content-Encoding': 'gzip' } : { 'Content-Length': size }) });
  if (req.method === 'HEAD') return res.end();
  const stream = createReadStream(path);
  if (gzip) await pipeline(stream, createGzip({ level: 1 }), res);
  else await pipeline(stream, res);
}

export async function createRoomServer({ root, directory, port = 30000, host = '::', publicURL = '', adminKey = '', observeProbe } = {}) {
  directory = resolve(directory); root = resolve(root);
  await mkdir(directory, { recursive: true });
  if ((await lstat(directory)).isSymbolicLink()) throw new Error('Каталог комнат не должен быть символической ссылкой.');
  const keyFile = join(directory, 'host-key.txt');
  if (!adminKey) {
    try { adminKey = (await readFile(keyFile, 'utf8')).trim(); }
    catch (e) { if (e.code !== 'ENOENT') throw e; adminKey = random(); await writeFile(keyFile, adminKey, { flag: 'wx', mode: 0o600 }); }
  }
  if (adminKey.length < 24) throw new Error('Ключ сервера должен содержать не менее 24 символов.');
  const rooms = new Map(); let closing = false;
  const maxAsset = 256 * 1024 * 1024, maxRoomBytes = 5 * 1024 ** 3;
  async function persist(room) {
    const temp = join(room.path, `state-${random()}.tmp`);
    try {
      await writeFile(temp, JSON.stringify({ id: room.id, name: room.name, project: room.project, revision: room.revision, inviteHash: room.inviteHash, members: room.members, assets: room.assets, marks: room.marks }), { mode: 0o600 });
      await rename(temp, join(room.path, 'room.json'));
    } finally { await rm(temp, { force: true }); }
  }
  const runtime = value => ({ marks: [], ...value, path: join(directory, value.id), peers: new Set(), queue: Promise.resolve(), uploads: 0, motionSequence: 0 });
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^[a-f0-9]{48}$/.test(entry.name)) continue;
    try { const data = JSON.parse(await readFile(join(directory, entry.name, 'room.json'), 'utf8')); data.project = validateProject(data.project); if (data.id !== entry.name || !Array.isArray(data.members) || !data.assets) throw new Error('Некорректная комната.'); rooms.set(data.id, runtime(data)); }
    catch (e) { console.warn(`Комната ${entry.name} не загружена; файлы сохранены: ${e.message}`); }
  }
  const serialize = (room, fn) => { const result = room.queue.then(fn); room.queue = result.catch(() => {}); return result; };
  function member(room, token) { const m = room.members.find(m => same(m.tokenHash, hash(token || ''))); if (!m) throw error('Нет доступа к комнате.', 401); return m; }
  const bearer = req => req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : '';
  function metadata(room, project) {
    const result = [];
    for (const id of assetReferences(project)) {
      const file = room.assets[id]?.copy || room.assets[id];
      if (!file) continue;
      const { name, kind, size, hash, sourceSize, delivery } = file;
      result.push({ id, name, kind, size, hash, sourceSize, delivery: needsCopy(file) ? 'legacy' : delivery });
    }
    return result;
  }
  function storedFiles(room) {
    return Object.values(room.assets).flatMap(a => a.copy ? [a, a.copy] : [a]);
  }
  function presence(room) {
    const scene = room.project.scenes.find(s => s.id === room.project.activeId);
    const members = new Map();
    for (const peer of room.peers) {
      if (peer.ws.readyState !== 1) continue;
      if (peer.avatarId && (scene.config.perspective !== 'game' || !isAvatar(scene.figures.find(f => f.id === peer.avatarId)))) peer.avatarId = null;
      const { id, name, role } = peer.member;
      members.set(id, { id, name, role, color: memberColor(room, peer.member), ...(peer.avatarId ? { avatarId: peer.avatarId } : {}) });
    }
    return [...members.values()];
  }
  function taken(peer, id) {
    return !!id && [...peer.room.peers].some(other => other !== peer && other.ws.readyState === 1 && other.avatarId === id);
  }
  function send(peer, data) { if (peer.ws.readyState !== 1) return; if (peer.ws.bufferedAmount > 4 * 1024 * 1024) { peer.ws.close(1013, 'Slow connection'); return; } peer.ws.send(JSON.stringify(data)); }
  const table = createTableChannel({ send, serialize, persist, presence, broadcast });
  function snapshot(room, m) { const project = visibleProject(room.project, m.role); return { project, assets: metadata(room, project), revision: room.revision, session: { role: m.role, playerId: m.id }, name: room.name, members: presence(room) }; }
  function broadcast(room, through) {
    const members = presence(room);
    // A role sees the same immutable snapshot. Most players also share the
    // last snapshot, so a busy room only needs one diff per audience.
    const views = new Map(), deltas = new Map();
    for (const peer of room.peers) {
      if (!peer.member) continue;
      const { role } = peer.member;
      if (!views.has(role)) views.set(role, { project: visibleProject(room.project, role) });
      const view = views.get(role);
      if (!deltas.has(peer.previous)) deltas.set(peer.previous, diffProject(peer.previous, view.project));
      const operations = deltas.get(peer.previous);
      const packet = { type: 'patch', revision: room.revision, through, operations };
      if (!peer.compact || !operations.length || !operations.every(isPose)) {
        packet.assets = view.assets ??= metadata(room, view.project);
        packet.members = members;
      }
      send(peer, packet);
      peer.previous = view.project;
    }
  }
  const server = createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Hollowtable-Asset, tuna-skip-browser-warning');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/network-check/')) {
        if (req.method !== 'GET' || !observeProbe?.(url.pathname)) throw error('Not found', 404);
        json(res, { ok: true }); return;
      }
      if (url.pathname === '/api/rooms/status' && req.method === 'GET') { json(res, { protocol: 1, publicURL, maxAssetBytes: maxAsset }); return; }
      if (url.pathname === '/api/rooms' && req.method === 'POST') {
        if (!same(bearer(req), adminKey)) throw error('Неверный ключ сервера.', 403);
        if (rooms.size >= 8) throw error('Достигнут предел: 8 комнат. Удали завершённые комнаты.');
        const input = await jsonBody(req), project = validateProject(input.project);
        const id = random(), token = random(), inviteToken = random();
        const room = runtime({ id, name: String(input.name || 'Партия').slice(0, 100), project, revision: 0, inviteHash: hash(inviteToken), assets: {}, members: [{ id: random(), name: 'ГМ', role: 'gm', tokenHash: hash(token), receipts: [] }] });
        await mkdir(join(room.path, 'blobs'), { recursive: true }); await persist(room); rooms.set(id, room);
        json(res, { id, token, inviteToken, ...snapshot(room, room.members[0]) }, 201); return;
      }
      const match = url.pathname.match(/^\/api\/rooms\/([a-f0-9]{48})(?:\/(join|session|assets)(?:\/([a-zA-Z0-9_.-]{1,128}))?)?$/);
      if (match) {
        const room = rooms.get(match[1]); if (!room) throw error('Комната не найдена.', 404);
        const action = match[2], assetId = match[3];
        if (action === 'join' && req.method === 'POST') {
          const input = await jsonBody(req, 4096);
          if (!same(hash(input.inviteToken || ''), room.inviteHash)) throw error('Неверное приглашение.', 403);
          await serialize(room, async () => {
            if (room.members.length >= 32) throw error('Комната заполнена.');
            const token = random(), name = String(input.name || 'Игрок').trim().slice(0, 60) || 'Игрок';
            const m = { id: random(), name, role: 'player', tokenHash: hash(token), receipts: [] };
            room.members.push(m); await persist(room); json(res, { id: room.id, token, ...snapshot(room, m) }, 201);
          }); return;
        }
        const m = member(room, bearer(req));
        if (action === 'session' && req.method === 'GET') { json(res, snapshot(room, m)); return; }
        if (!action && req.method === 'DELETE') {
          if (m.role !== 'gm') throw error('Комнату закрывает только ГМ.', 403);
          await serialize(room, async () => {
            if (room.uploads) throw error('Дождись загрузки файлов.');
            rooms.delete(room.id); for (const peer of room.peers) peer.ws.close(4004, 'Room closed');
            const target = resolve(room.path); if (!target.startsWith(directory + sep) || !/^[a-f0-9]{48}$/.test(room.id)) throw error('Некорректный путь.');
            await rm(target, { recursive: true, force: true }); json(res, { closed: true, project: room.project });
          }); return;
        }
        if (action === 'assets' && assetId && req.method === 'GET') {
          if (!assetReferences(visibleProject(room.project, m.role)).has(assetId)) throw error('Материал недоступен.', 403);
          const asset = room.assets[assetId]?.copy || room.assets[assetId]; if (!asset) throw error('ГМ ещё не передал материал.', 404);
          const path = join(room.path, 'blobs', asset.hash), info = await stat(path);
          await serveFile(req, res, path, info.size, 'application/octet-stream', /\.glb$/i.test(asset.name)); return;
        }
        if (action === 'assets' && assetId && req.method === 'POST') {
          if (m.role !== 'gm') throw error('Материалы загружает только ГМ.', 403);
          if (room.uploads >= 2) throw error('Слишком много одновременных загрузок.', 429);
          if (!assetReferences(room.project).has(assetId)) throw error('Материал не относится к текущей сцене.');
          const meta = JSON.parse(decodeURIComponent(req.headers['x-hollowtable-asset'] || ''));
          if (typeof meta.name !== 'string' || meta.name.length > 255 || !['figure', 'prop', 'image', 'map', 'texture', 'scene'].includes(meta.kind)) throw error('Некорректные метаданные.');
          if (Number(req.headers['content-length']) > maxAsset) throw error('Файл больше 256 МиБ.', 413);
          const used = storedFiles(room).reduce((total, a) => total + a.size, 0);
          if (used + maxAsset * room.uploads >= maxRoomBytes) throw error('Лимит комнаты — 5 ГиБ.', 413);
          const temporary = join(room.path, `upload-${random()}.tmp`), digest = createHash('sha256'); let size = 0;
          room.uploads++;
          try {
            await pipeline(req, new Transform({ transform(chunk, encoding, callback) { size += chunk.length; if (size > maxAsset) callback(error('Файл больше 256 МиБ.', 413)); else { digest.update(chunk); callback(null, chunk); } } }), createWriteStream(temporary, { flags: 'wx', mode: 0o600 }));
            const digestHex = digest.digest('hex');
            await serialize(room, async () => {
              if (!rooms.has(room.id)) throw error('Комната закрыта.');
              const { name, kind, delivery, sourceSize } = meta;
              const file = { name, kind, size, hash: digestHex };
              if (delivery !== undefined) {
                if (!['original', 'compact', 'placeholder'].includes(delivery) || !/\.glb$/i.test(name)
                  || !['figure', 'prop', 'map'].includes(kind) || !Number.isSafeInteger(sourceSize)
                  || sourceSize < size || (delivery === 'original' && sourceSize !== size)
                  || (delivery === 'compact' && (!size || size > modelLimit(kind)))
                  || (delivery === 'placeholder' && size !== 0)) throw error('Некорректная копия модели.');
                Object.assign(file, { delivery, sourceSize });
              }
              // Older rooms store an immutable original. Add one derivative only
              // if the local library still holds that exact source.
              const prior = room.assets[assetId], existing = prior?.copy || prior;
              const upgrade = prior && !prior.copy && needsCopy(prior) && prior.hash === meta.copyOf
                && prior.size === sourceSize && prior.kind === kind && prior.name === name && delivery;
              if (existing && !upgrade) {
                if (existing.hash !== digestHex) throw error('ID материала неизменяемый: импортируй изменённый файл как новый материал.', 409);
                json(res, { saved: true, hash: digestHex }); return;
              }
              const unique = new Map(storedFiles(room).map(a => [a.hash, a.size])); unique.set(digestHex, size);
              if ([...unique.values()].reduce((sum, n) => sum + n, 0) > maxRoomBytes) throw error('Лимит комнаты — 5 ГиБ.', 413);
              try { await stat(join(room.path, 'blobs', digestHex)); await rm(temporary, { force: true }); }
              catch (e) { if (e.code !== 'ENOENT') throw e; await rename(temporary, join(room.path, 'blobs', digestHex)); }
              if (upgrade) prior.copy = file;
              else room.assets[assetId] = file;
              await persist(room); broadcast(room); json(res, { saved: true, hash: digestHex });
            });
          } finally { room.uploads--; await rm(temporary, { force: true }); }
          return;
        }
        throw error('Неизвестный запрос.', 404);
      }
      if (url.pathname.startsWith('/api/')) throw error('Неизвестный API.', 404);
      const path = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
      const target = resolve(root, '.' + path);
      const normalized = '/' + relative(root, target).replaceAll('\\', '/');
      const allowed = ['/index.html', '/styles.css', '/library.css', '/extensions.css', '/network.css', '/hud.css'].includes(normalized)
        || ['/src/', '/sdk/', '/examples/extensions/', '/node_modules/babylonjs/', '/node_modules/babylonjs-loaders/', '/node_modules/three/'].some(prefix => normalized.startsWith(prefix));
      if (!allowed || !target.startsWith(root + sep) || !['GET', 'HEAD'].includes(req.method)) throw error('Not found', 404);
      const info = await stat(target); if (!info.isFile()) throw error('Not found', 404);
      const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.svg': 'image/svg+xml', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm' };
      await serveFile(req, res, target, info.size, mime[extname(target)] || 'application/octet-stream', /\.(?:m?js|html|css|svg|json|wasm)$/i.test(target));
    } catch (e) { if (!res.headersSent && !res.destroyed) json(res, { error: e.message }, e.status || 400); else res.destroy(); }
  });
  server.requestTimeout = 120000;
  const wss = new WebSocketServer({ server, path: '/socket', maxPayload: 2 * 1024 * 1024, perMessageDeflate: false });
  // ws forwards the HTTP server's bind errors; handle both emitters so EADDRINUSE rejects normally.
  wss.on('error', e => { if (server.listening) console.warn('WebSocket: ' + e.message); });
  wss.on('connection', ws => {
    const peer = { ws, member: null, room: null, previous: null, count: 0, at: Date.now(), alive: true };
    const timeout = setTimeout(() => { if (!peer.member) ws.close(4001, 'Authentication required'); }, 8000);
    ws.on('pong', () => { peer.alive = true; });
    ws.on('error', () => {});
    ws.on('message', async bytes => {
      let data;
      try {
        if (Date.now() - peer.at > 1000) { peer.at = Date.now(); peer.count = 0; }
        if (++peer.count > 40) throw error('Слишком много сообщений.');
        data = JSON.parse(bytes.toString());
        if (!peer.member) {
          const room = rooms.get(data.roomId); if (data.type !== 'auth' || !room) throw error('Комната недоступна.');
          const identity = member(room, data.token);
          if (room.peers.size >= 16 && ![...room.peers].some(p => p.member.id === identity.id)) throw error('Не более 16 соединений.');
          peer.member = identity; peer.room = room;
          peer.historyId = random();
          room.history ??= new TableHistory();
          peer.compact = data.compact === true;
          // One connection per identity, so reload/reconnect cannot create conflicting writers.
          for (const old of room.peers) if (old.member.id === peer.member.id) old.ws.close(4002, 'Reconnected elsewhere');
          room.peers.add(peer); clearTimeout(timeout); peer.previous = visibleProject(room.project, peer.member.role);
          send(peer, { type: 'snapshot', table: tableSnapshot(room), motion: true, ...snapshot(room, peer.member) }); broadcast(room); return;
        }
        const room = peer.room;
        if (!room.peers.has(peer) || ws.readyState !== 1) throw error('Соединение закрыто.');
        if (['signal', 'selection', 'mark', 'erase', 'profile', 'undo'].includes(data.type)) {
          await table.receive(peer, data);
          if (data.ack && validId(data.id)) send(peer, { type: 'ack', id: data.id, revision: room.revision });
          return;
        }
        if (data.type === 'sceneEvent') {
          const scene = room.project.scenes.find(s => s.id === room.project.activeId);
          if (bytes.length > 4608 || scene.config.perspective !== 'package' || data.sceneId !== scene.id || data.packageId !== scene.config.packageId) return;
          const { id, role, name } = peer.member;
          const message = { type: 'sceneEvent', sceneId: scene.id, packageId: scene.config.packageId, from: { id, name, role }, data: safeJSON(data.data, 4096) };
          for (const other of room.peers) if (other.ws.bufferedAmount < 65536) send(other, message);
          return;
        }
        if (data.type === 'avatar') {
          const scene = room.project.scenes.find(s => s.id === room.project.activeId);
          if (data.id !== null && (data.sceneId !== scene.id || scene.config.perspective !== 'game' ||
              !isAvatar(scene.figures.find(f => f.id === data.id)) || taken(peer, data.id))) {
            send(peer, { type: 'avatarDenied', id: data.id }); return;
          }
          if (peer.avatarId !== data.id) {
            peer.avatarId = data.id;
            const members = presence(room);
            for (const other of room.peers) send(other, { type: 'members', members });
          }
          return;
        }
        if (data.type === 'motion') {
          if (bytes.length > 1024) return;
          if (peer.member.role !== 'gm' && taken(peer, data.id)) return;
          const pose = visibleMotion(room.project, data, peer.member.role);
          if (!pose) return;
          pose.sequence = ++room.motionSequence;
          for (const other of room.peers) {
            if (other !== peer && other.ws.bufferedAmount < 65536) send(other, pose);
          }
          return;
        }
        if (data.type !== 'operations' || !validId(data.id)) throw error('Неизвестное сообщение.');
        // A save already queued here must not overwrite a newer pose on screen.
        const through = room.motionSequence;
        await serialize(room, async () => {
          if (!rooms.has(room.id)) throw error('Комната закрыта.');
          if (peer.member.receipts.includes(data.id)) { send(peer, { type: 'ack', id: data.id, revision: room.revision }); return; }
          if (peer.member.role !== 'gm' && Array.isArray(data.operations) && data.operations.some(op => taken(peer, op?.id))) throw error('Аватар занят другим игроком.');
          const next = updateProject(room.project, data.operations, peer.member.role);
          const receipts = [...peer.member.receipts, data.id].slice(-128);
          const switched = room.project.activeId !== next.activeId;
          const marks = room.marks.filter(m => next.scenes.some(s => s.id === m.sceneId));
          await persist({ ...room, project: next, marks, revision: room.revision + 1, members: room.members.map(m => m === peer.member ? { ...m, receipts } : m) });
          table.recordFigures(peer, next, data);
          room.project = next; room.revision++; peer.member.receipts = receipts;
          room.marks = marks; table.reconcile(room, switched);
          // Ack precedes the canonical delta on this ordered WebSocket.
          send(peer, { type: 'ack', id: data.id, revision: room.revision }); broadcast(room, through);
        });
      } catch (e) { send(peer, { type: 'error', id: data?.id, message: e.message }); if (!peer.member) ws.close(4001, 'Authentication failed'); }
    });
    ws.on('close', () => { clearTimeout(timeout); if (peer.room) { peer.room.peers.delete(peer); broadcast(peer.room); } });
  });
  const heartbeat = setInterval(() => { for (const room of rooms.values()) for (const peer of room.peers) { if (!peer.alive) peer.ws.terminate(); else { peer.alive = false; peer.ws.ping(); } } }, 20000); heartbeat.unref();
  const listen = address => new Promise((resolve, reject) => {
    const failed = e => { server.removeListener('listening', ready); reject(e); };
    const ready = () => { server.removeListener('error', failed); resolve(); };
    server.once('error', failed); server.once('listening', ready); server.listen({ port, host: address, ipv6Only: false });
  });
  try {
    try { await listen(host); }
    catch (e) { if (host !== '::' || !['EAFNOSUPPORT', 'EADDRNOTAVAIL', 'ENOTSUP'].includes(e.code)) throw e; await listen('0.0.0.0'); }
  } catch (e) { clearInterval(heartbeat); await new Promise(resolve => wss.close(resolve)); throw e; }
  return { server, rooms, adminKey, port: server.address().port, host: server.address().address, publicURL,
    async close() { if (closing) return; closing = true; clearInterval(heartbeat); for (const room of rooms.values()) for (const peer of room.peers) peer.ws.terminate(); await Promise.all([...rooms.values()].map(r => r.queue)); await new Promise(resolve => wss.close(resolve)); await new Promise(resolve => server.close(resolve)); },
  };
}
