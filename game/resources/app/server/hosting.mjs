import { networkInterfaces } from 'node:os';
import { isIP } from 'node:net';
import { createPortMapper } from './portMapping.mjs';
import { isDocumentationIPv4, serverOrigin } from '../src/network/invitations.js';

export function isPublicIPv4(address) {
  if (isIP(address) !== 4) return false;
  if (isDocumentationIPv4(address)) return false;
  const [a, b] = address.split('.').map(Number);
  return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
    || (a === 198 && (b === 18 || b === 19)));
}

export function isPublicIPv6(address) {
  return isIP(address) === 6 && /^[23][0-9a-f]{3}:/i.test(address) && !/^2001:db8:/i.test(address);
}

export function isLocalSetupRequest(req) {
  try {
    const origin = `http://${req.headers.host}`;
    return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname)
      && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
      && (!req.headers.origin || req.headers.origin === origin)
      && req.headers['sec-fetch-site'] !== 'cross-site';
  } catch { return false; }
}

async function bounded(work, milliseconds = 15000) {
  let timer;
  try { return await Promise.race([work, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Роутер не ответил вовремя.')), milliseconds); })]); }
  finally { clearTimeout(timer); }
}

export function createHosting({ port, host = '::', publicURL = '', interfaces = networkInterfaces, routedAddress = '', createClient = options => createPortMapper({ ...options, publicAddress: isPublicIPv4 }), externalCheck, renewMs = 10 * 60 * 1000 }) {
  let configurationError = '';
  if (publicURL) {
    try { publicURL = serverOrigin(publicURL); }
    catch (error) { configurationError = error.message; publicURL = ''; }
  }
  let client, renewal, pending, pendingRenewal, closed = false;
  let routerInfo = null, lastError = '', permanent = false, mappedPort = false;
  let externalResult = { status: 'not-tested', results: [] };
  let status = configurationError ? 'error' : publicURL ? 'configured' : 'idle', internetURL = publicURL;
  let message = configurationError || (publicURL ? 'Используется заданный внешний адрес. Доступность извне не проверена.' : 'В одной сети можно играть сразу. Для интернета настрой доступ к этому ПК.');
  const mapping = { public: port, private: ['0.0.0.0', '::'].includes(host) ? port : { host, port }, protocol: 'TCP', ttl: 1200, description: 'PerspectiveVTT' };
  function snapshot() {
    const entries = Object.entries(interfaces()).flatMap(([name, addresses]) => (addresses || []).filter(a => a && !a.internal && (host === '::' || (host === '0.0.0.0' && a.family === 'IPv4') || a.address === host)).map(a => ({ name, address: a.address, family: a.family })));
    const addresses = [...new Set(entries.filter(a => a.family === 'IPv4' && !a.address.startsWith('169.254.')).map(a => a.address))];
    addresses.sort((a, b) => Number(b === routedAddress) - Number(a === routedAddress));
    const lanURLs = addresses.map(address => `http://${address}:${port}`);
    const zeroTierURLs = entries.filter(a => a.family === 'IPv4' && !a.address.startsWith('169.254.') && /zerotier/i.test(a.name)).map(a => `http://${a.address}:${port}`);
    const ipv6URLs = [...new Set(entries.filter(a => isPublicIPv6(a.address)).map(a => `http://[${a.address}]:${port}`))];
    const internetURLs = [...new Set([internetURL, ...(externalResult.results || []).map(result => result.url), ...ipv6URLs].filter(Boolean))];
    const currentMessage = status === 'idle' && ipv6URLs.length ? 'Есть прямой IPv6-адрес. Игрокам тоже нужен IPv6; разреши входящий TCP-порт партии в брандмауэре. UPnP можно настроить отдельно для IPv4.' : message;
    return { lanURLs, zeroTierURLs, ipv6URLs, internetURLs, configuredURL: publicURL, publicURL: internetURLs[0] || '', port, host, status, message: currentMessage, localOnly: !lanURLs.length && !ipv6URLs.length, externalCheck: externalResult,
      diagnostics: { interfaces: entries, routedAddress, router: routerInfo, portMapped: mappedPort, upnpMapped: mappedPort, lease: mappedPort ? permanent ? 'permanent' : `${routerInfo?.leaseSeconds || 1200} seconds` : null, lastError, externalReachability: externalResult.status } };
  }
  async function disposeClient(target) { if (target) await bounded(target.destroy(), 2500).catch(() => {}); }
  async function unmap(target) { if (target) await bounded(target.portUnmapping(mapping), 2500).catch(() => {}); }
  async function renew() {
    if (closed || !client) return;
    try {
      await bounded(client.portMapping(mapping)); routerInfo = client.info?.() || routerInfo;
      if (isPublicIPv4(routerInfo?.wanAddress)) internetURL = `http://${routerInfo.wanAddress}:${routerInfo.externalPort || port}`;
    }
    catch (e) { status = 'error'; lastError = e.message; internetURL = publicURL; mappedPort = false; message = 'Не удалось продлить UPnP. Проверь роутер и повтори настройку доступа.'; clearInterval(renewal); }
  }
  async function configure({ address } = {}) {
    if (closed) throw new Error('Сервер остановлен.');
    if (publicURL || status === 'mapped') return snapshot();
    if (!snapshot().lanURLs.length) { status = snapshot().ipv6URLs.length ? 'ipv6' : 'error'; message = snapshot().ipv6URLs.length ? 'Есть прямой IPv6-адрес. Для входа игроку тоже нужен IPv6 и разрешение TCP-порта партии в брандмауэре.' : 'Нет сетевого адреса для игроков. Сервер должен слушать все интерфейсы.'; return snapshot(); }
    if (address && !snapshot().lanURLs.some(url => new URL(url).hostname === address)) throw new Error('Выбери сетевой интерфейс этого компьютера.');
    clearInterval(renewal); await unmap(client); await disposeClient(client);
    lastError = ''; permanent = false; mappedPort = false; routerInfo = null; mapping.ttl = 1200;
    status = 'searching'; message = 'Настраиваю прямой доступ…';
    const target = createClient({ address }); client = target;
    let mapped = false, expired = false;
    try {
      const ip = await bounded(target.externalIp());
      if (isIP(ip) !== 4) throw new Error('Роутер вернул некорректный IPv4-адрес.');
      routerInfo = target.info?.() || { wanAddress: ip };
      const work = (async () => {
        try { await target.portMapping({ ...mapping }); }
        catch (e) {
          if (!/permanent lease|725/i.test(e.message)) throw e;
          mapping.ttl = 0; permanent = true;
          await target.portMapping({ ...mapping });
        }
      })().then(async () => {
        mapped = true;
        if (expired) {
          // A timed-out SOAP request may still finish after the discovery client closed.
          const cleanup = createClient({ address }); await unmap(cleanup); await disposeClient(cleanup);
        } else if (closed) await unmap(target);
      });
      await bounded(work);
      if (closed) throw new Error('Сервер остановлен.');
      mappedPort = true;
      routerInfo = target.info?.() || routerInfo;
      const actualIP = routerInfo?.wanAddress || ip, externalPort = routerInfo?.externalPort || port;
      internetURL = isPublicIPv4(actualIP) ? `http://${actualIP}:${externalPort}` : ''; status = internetURL ? 'mapped' : 'private';
      message = internetURL ? `Роутер настроен: TCP ${port}. Доступность из интернета не проверена. Разреши PerspectiveVTT в брандмауэре; ПК должен оставаться включённым.`
        : `Порт TCP ${port} открыт на роутере, но его IPv4 ${actualIP} непубличный. Это ещё не проверка подключения игроков. ${snapshot().ipv6URLs.length ? 'Есть прямые IPv6-ссылки; игрокам тоже нужен IPv6.' : 'На этом ПК глобальный IPv6 не найден. Проверь настройки входящего доступа на ПК ГМа.'}`;
      if (permanent) message += ' Роутер принимает только бессрочное правило: оно удаляется при штатном завершении; после аварийного закрытия может остаться.';
      if (!permanent) { renewal = setInterval(() => { pendingRenewal = renew(); }, Math.min(renewMs, Math.max(1000, (routerInfo?.leaseSeconds || 1200) * 500))); renewal.unref?.(); }
    } catch (e) {
      expired = true;
      if (mapped) await unmap(target);
      await disposeClient(target); client = null;
      status = 'error'; internetURL = ''; mappedPort = false; lastError = e.message;
      message = `Автоматическая настройка: ${e.message} Проверь входящий TCP ${port} на ПК ГМа и роутере. ${snapshot().ipv6URLs.length ? 'Прямые IPv6-ссылки остаются доступны для проверки.' : 'Если Foundry работает на этом ПК, сравни её адрес, порт и правило брандмауэра с PerspectiveVTT.'}`;
    }
    return snapshot();
  }
  return {
    snapshot,
    configure(options) {
      if (!pending) pending = (async () => {
        await configure(options);
        if (externalCheck && !closed && !snapshot().localOnly) {
          externalResult = { status: 'checking', results: [] };
          try {
            externalResult = await externalCheck(snapshot(), { force: options?.recheck === true });
            if (externalResult.selectedURL) internetURL = externalResult.selectedURL;
          } catch (error) { externalResult = { status: 'unknown', results: [], message: 'Служба внешней проверки не ответила.', errors: [error.message] }; }
        }
        return snapshot();
      })().finally(() => { pending = null; });
      return pending;
    },
    async close() {
      closed = true; clearInterval(renewal);
      await pending?.catch(() => {});
      await pendingRenewal;
      await unmap(client); await disposeClient(client); client = null;
    },
  };
}
