import { createSocket } from 'node:dgram';
import { networkInterfaces } from 'node:os';
import { isIP } from 'node:net';
import Device from '@silentbot1/nat-api/lib/upnp/device.js';

// Discover every responding router instead of accepting the first virtual/LAN interface.
export async function discoverGateways({ address, interfaces = networkInterfaces, timeout = 1800, signal } = {}) {
  const sockets = [], found = new Map();
  const addresses = [...new Set(Object.values(interfaces()).flat().filter(a => a && a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.') && (!address || a.address === address)).map(a => a.address))];
  if (!addresses.length) throw new Error('Нет подходящего IPv4-интерфейса для поиска роутера.');
  let finish;
  const completed = new Promise(resolve => { finish = resolve; });
  const timer = setTimeout(finish, timeout);
  signal?.addEventListener('abort', finish, { once: true });
  try {
    if (signal?.aborted) return [];
    for (const localAddress of addresses) {
      const socket = createSocket('udp4'); sockets.push(socket);
      socket.on('error', () => {});
      socket.on('message', (bytes, peer) => {
        const headers = Object.fromEntries(bytes.toString().split('\r\n').slice(1).flatMap(line => { const at = line.indexOf(':'); return at < 0 ? [] : [[line.slice(0, at).trim().toLowerCase(), line.slice(at + 1).trim()]]; }));
        try {
          const location = new URL(headers.location);
          if (!['http:', 'https:'].includes(location.protocol) || location.username || location.password || location.hostname !== peer.address || isIP(location.hostname) !== 4) return;
          const key = `${location.href}|${localAddress}`;
          found.set(key, { location: location.href, localAddress });
        } catch {}
      });
      socket.bind(0, localAddress, () => {
        if (signal?.aborted) return;
        for (const version of [1, 2]) {
          const query = Buffer.from(`M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 1\r\nST: urn:schemas-upnp-org:device:InternetGatewayDevice:${version}\r\n\r\n`);
          socket.send(query, 1900, '239.255.255.250', () => {});
        }
      });
    }
    await completed;
    return [...found.values()];
  } finally {
    clearTimeout(timer); signal?.removeEventListener('abort', finish);
    for (const socket of sockets) { try { socket.close(); } catch {} }
  }
}

function field(body, suffix, name) {
  const key = Object.keys(body).find(key => key.endsWith(suffix));
  if (!key || typeof body[key]?.[name] !== 'string') throw new Error('Некорректный ответ UPnP.');
  return body[key][name];
}

export function createUPnPClient({ address, publicAddress, discover = discoverGateways, createDevice = location => new Device({ url: location }) } = {}) {
  const controller = new AbortController();
  let router, pending;
  async function selected() {
    if (controller.signal.aborted) throw new Error('Поиск роутера остановлен.');
    pending ||= (async () => {
      const candidates = await discover({ address, signal: controller.signal });
      if (controller.signal.aborted) throw new Error('Поиск роутера остановлен.');
      const replies = await Promise.all(candidates.map(async item => {
        let timer;
        try {
          const device = createDevice(item.location);
          const body = await Promise.race([device.run('GetExternalIPAddress', []), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('UPnP timeout')), 3500); })]);
          return { ...item, device, wanAddress: field(body, 'GetExternalIPAddressResponse', 'NewExternalIPAddress') };
        } catch { return null; } finally { clearTimeout(timer); }
      }));
      const available = replies.filter(Boolean);
      router = available.find(item => publicAddress?.(item.wanAddress)) || available[0];
      if (!router) throw new Error('Роутер с UPnP не найден на выбранных сетевых интерфейсах.');
      return router;
    })();
    return pending;
  }
  return {
    async externalIp() { return (await selected()).wanAddress; },
    async portMapping(options) {
      const r = await selected();
      return r.device.run('AddPortMapping', [
        ['NewRemoteHost', ''], ['NewExternalPort', options.public], ['NewProtocol', 'TCP'],
        ['NewInternalPort', typeof options.private === 'object' ? options.private.port : options.private],
        ['NewInternalClient', typeof options.private === 'object' ? options.private.host : r.localAddress],
        ['NewEnabled', 1], ['NewPortMappingDescription', 'PerspectiveVTT'], ['NewLeaseDuration', options.ttl],
      ]);
    },
    async portUnmapping(options) {
      const r = await selected();
      return r.device.run('DeletePortMapping', [['NewRemoteHost', ''], ['NewExternalPort', options.public], ['NewProtocol', 'TCP']]);
    },
    info() { return router ? { gateway: router.location, localAddress: router.localAddress, wanAddress: router.wanAddress } : null; },
    async destroy() { controller.abort(); },
  };
}
