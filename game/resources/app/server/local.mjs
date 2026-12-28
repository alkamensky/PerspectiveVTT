// Local app server plus the default on-disk assets library. Loopback only.
import { createServer } from 'node:http';
import { readdir, readFile, stat } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDefaultLibrary, serveLibrary } from './library.mjs';
import { createRoomServer } from './rooms.mjs';
import { createHosting, isLocalSetupRequest, isPublicIPv4, isPublicIPv6 } from './hosting.mjs';
import { routedIPv4 } from './network.mjs';
import { createFirewallAccess } from './firewall.mjs';
import { createExternalReachability } from './reachability.mjs';
import { createTunnels, installedClients, checkTunnel } from './tunnels.mjs';


// Shared lifecycle for the browser CLI and the Electron server worker.
export async function createLocalServer({ root = resolve(fileURLToPath(new URL('../', import.meta.url))), env = process.env } = {}) {
  const port = Number(env.PORT || 5173);
  const roomPort = Number(env.ROOM_PORT || 30000);
  const reachability = createExternalReachability({ isPublicAddress: address => isPublicIPv4(address) || isPublicIPv6(address) });
  const library = await openDefaultLibrary(env.HOLLOWTABLE_ASSETS || resolve(root, '..', 'assets'));
  let roomService = null, roomStartupError = '';
  if (env.HOLLOWTABLE_MULTIPLAYER !== '0') {
    try {
      roomService = await createRoomServer({ root, directory: env.HOLLOWTABLE_ROOMS || (env.HOLLOWTABLE_ASSETS ? resolve(env.HOLLOWTABLE_ASSETS, '.rooms') : resolve(root, '..', 'rooms')), port: roomPort, host: env.ROOM_HOST || '::', publicURL: env.PUBLIC_URL || '', adminKey: env.HOLLOWTABLE_ROOM_KEY || '', observeProbe: path => reachability.observeProbe(path) });
      console.log(`Сервер комнат: порт ${roomService.port}. Меню ♧ создаёт приглашение.`);
    } catch (e) { roomStartupError = e.code === 'EADDRINUSE' ? `Игровой порт ${roomPort} занят. Закрой Foundry или предыдущий процесс PerspectiveVTT и перезапусти игру.` : e.message; console.warn('Сервер комнат не запущен: ' + roomStartupError); }
  }
  const hosting = roomService && createHosting({ port: roomService.port, host: roomService.host, publicURL: roomService.publicURL, routedAddress: await routedIPv4(), externalCheck: env.HOLLOWTABLE_EXTERNAL_CHECK === '0' ? null : (network, options) => reachability.check(network, options) });
  const firewall = roomService && createFirewallAccess({ port: roomService.port });
  const tunnels = roomService && createTunnels({
    port: roomService.port, executables: installedClients(root, env),
    verify: (origin, signal) => checkTunnel(origin, signal, reachability.issueProbe),
  });
  const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.glb': 'model/gltf-binary' };
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      // Only the private GM server lists locally available SDK modules.
      // Reading a catalog must not execute module code or change the campaign.
      if (url.pathname === '/api/modules') {
        if (!isLocalSetupRequest(req)) { res.writeHead(403); res.end(); return; }
        if (req.method !== 'GET') { res.writeHead(405, { Allow: 'GET' }); res.end(); return; }
        const directory = resolve(root, 'examples/extensions');
        const folders = await readdir(directory, { withFileTypes: true });
        const manifests = [];
        for (const folder of folders) {
          if (!folder.isDirectory()) continue;
          const files = await readdir(resolve(directory, folder.name), { withFileTypes: true });
          if (files.some(file => file.isFile() && file.name === 'manifest.json')) {
            manifests.push('/examples/extensions/' + encodeURIComponent(folder.name) + '/manifest.json');
          }
        }
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(manifests)); return;
      }
      if (['/api/multiplayer/setup', '/api/multiplayer/internet', '/api/multiplayer/tunnel'].includes(url.pathname)) {
        if (!isLocalSetupRequest(req)) { res.writeHead(403); res.end('Forbidden'); return; }
        const method = url.pathname.endsWith('/setup') ? 'GET' : 'POST';
        if (req.method !== method) { res.writeHead(405, { Allow: method }); res.end(); return; }
        if (!roomService) { res.writeHead(503, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: roomStartupError || 'Сервер партии не запущен. Перезапусти PerspectiveVTT.' })); return; }
        const tunnel = url.pathname.endsWith('/tunnel');
        if (tunnel && req.headers['content-type']?.split(';')[0] !== 'application/json') { res.writeHead(415); res.end(); return; }
        let options;
        if (method === 'POST') {
          let body = ''; for await (const bytes of req) { body += bytes; if (body.length > 2048) { res.writeHead(413); res.end(); return; } }
          options = body ? JSON.parse(body) : {};
        }
        if (tunnel) {
          const controller = new AbortController();
          res.on('close', () => { if (!res.writableEnded) controller.abort(); });
          res.setHeader('Content-Type', 'application/json');
          res.setHeader('Cache-Control', 'no-store');
          try {
            if (options?.action === 'start') await tunnels.start(options, controller.signal);
            else if (options?.action === 'login') await tunnels.login(controller.signal);
            else if (options?.action === 'stop') tunnels.stop();
            else if (options?.action !== 'status') throw new Error('Неизвестное действие.');
            res.end(JSON.stringify(tunnels.snapshot()));
          } catch (error) { res.writeHead(400); res.end(JSON.stringify({ error: error.message })); }
          return;
        }
        if (method === 'POST' && !hosting.snapshot().localOnly) await firewall.ensure();
        const network = method === 'POST' ? await hosting.configure(options) : hosting.snapshot();
        network.firewall = firewall.snapshot();
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ setupVersion: 5, url: `http://127.0.0.1:${roomService.port}`, publicURL: network.publicURL || '', key: roomService.adminKey, hosting: network })); return;
      }
      if (await serveLibrary(req, res, url, library)) return;
      const urlPath = decodeURIComponent(url.pathname);
      const target = resolve(root, '.' + (urlPath === '/' ? '/index.html' : urlPath));
      if (target !== root && !target.startsWith(root + sep)) { res.writeHead(403); res.end('Forbidden'); return; }
      const info = await stat(target);
      if (!info.isFile()) { res.writeHead(404); res.end('Not found'); return; }
      const bytes = await readFile(target);
      res.writeHead(200, { 'Content-Type': mime[extname(target)] || 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      res.end(bytes);
    } catch { res.writeHead(404); res.end('Not found'); }
  });
  
  let closing;
  function close() {
    return closing ||= (async () => {
      tunnels?.stop();
      reachability.close();
      await new Promise((done, reject) => {
        if (!server.listening) return done();
        server.close(error => error ? reject(error) : done());
        server.closeIdleConnections();
      });
      await roomService?.close();
      await hosting?.close();
    })();
  }
  try {
    await new Promise((done, reject) => {
      const failed = error => { server.off('listening', ready); reject(error); };
      const ready = () => { server.off('error', failed); done(); };
      server.once('error', failed); server.once('listening', ready);
      server.listen(port, '127.0.0.1');
    });
  } catch (error) { await close(); throw error; }
  return { url: 'http://127.0.0.1:' + server.address().port, port: server.address().port,
    libraryPath: library.path, roomPort: roomService?.port, roomStartupError, close };
}
