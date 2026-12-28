import { randomBytes } from 'node:crypto';
import { isIP } from 'node:net';
import { lookup } from 'node:dns/promises';
import { Agent, get as httpsGet } from 'node:https';

const IP_SERVICE = 'https://api.ipify.org?format=json';
const CHECK_SERVICE = 'https://check-host.net';

async function remoteJSON(url, { signal, localAddress } = {}) {
  if (localAddress) return new Promise((resolve, reject) => {
    const agent = new Agent({ keepAlive: false }); let done = false;
    const finish = (error, value) => { if (done) return; done = true; agent.destroy(); error ? reject(error) : resolve(value); };
    const request = httpsGet(url, { family: 4, localAddress, agent, signal, timeout: 5000, headers: { Accept: 'application/json' } }, response => {
      if (response.statusCode !== 200) { response.resume(); finish(new Error(`HTTP ${response.statusCode}`)); return; }
      const chunks = []; let size = 0;
      response.on('data', chunk => { size += chunk.length; if (size > 65536) { request.destroy(new Error('Слишком большой ответ службы проверки.')); return; } chunks.push(chunk); });
      response.on('error', error => finish(error));
      response.on('end', () => { try { finish(null, JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (error) { finish(error); } });
    });
    request.on('timeout', () => request.destroy(new Error('Истекло время запроса через сетевой интерфейс.')));
    request.on('error', error => finish(error));
  });
  const response = await fetch(url, { headers: { Accept: 'application/json' }, credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.any([signal || new AbortController().signal, AbortSignal.timeout(5000)]) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  let size = 0; const chunks = [];
  for await (const chunk of response.body) {
    size += chunk.length; if (size > 65536) throw new Error('Слишком большой ответ службы проверки.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

// Bind only this IP-discovery request. No routes, proxy settings or adapters are changed.
export function discoveryInterfaces(network) {
  const virtual = /zerotier|tailscale|radmin|hamachi|throne|wireguard|wintun|loopback|(?:^|[\s_-])(?:tun|tap|vpn)(?:$|[\s\d_-])/i;
  const entries = (network.diagnostics?.interfaces || []).filter(item => item.family === 'IPv4' && isIP(item.address) === 4 && !item.address.startsWith('169.254.') && !virtual.test(item.name || ''));
  const preferred = network.diagnostics?.router?.localAddress || network.diagnostics?.routedAddress;
  entries.sort((a, b) => Number(b.address === preferred) - Number(a.address === preferred));
  return entries.filter((item, index) => entries.findIndex(other => other.address === item.address) === index).slice(0, 2);
}

function summaries(data, nodes) {
  const values = nodes.map(node => data?.[node]);
  const complete = values.length > 0 && values.every(value => Array.isArray(value) && value.length > 0 && value.every(Array.isArray));
  const rows = values.filter(Array.isArray).flat();
  const responded = rows.some(row => Number.isInteger(Number(row[3])) && Number(row[3]) >= 100 && Number(row[3]) <= 599);
  const failed = complete && rows.every(row => row[0] === 0 && row[3] == null && typeof row[2] === 'string');
  return { complete, responded, failed };
}

// The checker receives only a public address, port and an expiring probe marker.
// A TCP/HTTP response from an unrelated service is never confirmation of this game server.
export function createExternalReachability({ isPublicAddress, fetchJSON = remoteJSON, lookupAddresses = host => lookup(host, { all: true }), wait = ms => new Promise(resolve => setTimeout(resolve, ms)), now = Date.now, pollMs = 1250, maxPolls = 10, timeoutMs = 20000, cacheMs = 60000 } = {}) {
  if (typeof isPublicAddress !== 'function') throw new Error('Нужна проверка публичных IP-адресов.');
  const probes = new Map(), lifecycle = new AbortController(); let cached, pending, pendingKey;
  function issueProbe() {
    for (const [id, record] of probes) if (record.expires <= now()) probes.delete(id);
    while (probes.size >= 16) probes.delete(probes.keys().next().value);
    const id = randomBytes(24).toString('hex'), record = { expires: now() + 60000, observed: false };
    probes.set(id, record);
    return { path: `/api/network-check/${id}`, observed: () => record.observed, dispose: () => probes.delete(id) };
  }
  async function publicOrigin(value) {
    try {
      const url = new URL(value), host = url.hostname.replace(/^\[|\]$/g, '');
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) return '';
      if (isIP(host)) return isPublicAddress(host) ? url.origin : '';
      if (!host.includes('.') || /\.(localhost|local)$/i.test(host)) return '';
      let timer;
      const addresses = await Promise.race([lookupAddresses(host), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('DNS timeout')), 4000); })]).finally(() => clearTimeout(timer));
      return addresses.length && addresses.every(item => isPublicAddress(item.address)) ? url.origin : '';
    } catch { return ''; }
  }
  async function probeOrigin(origin, signal) {
    const probe = issueProbe();
    try {
      const request = new URL('/check-http', CHECK_SERVICE);
      request.searchParams.set('host', origin + probe.path); request.searchParams.set('max_nodes', '2');
      const job = await fetchJSON(request.href, { signal });
      if (job.ok !== 1 || typeof job.request_id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(job.request_id)) throw new Error('Служба не приняла проверку.');
      const nodes = Object.keys(job.nodes || {});
      if (!nodes.length || nodes.length > 16) throw new Error('Служба не выбрала проверяющий узел.');
      for (let attempt = 0; attempt < maxPolls; attempt++) {
        if (probe.observed()) return { url: origin, status: 'confirmed' };
        if (signal.aborted) throw new Error('Истекло время проверки.');
        await wait(pollMs);
        const result = await fetchJSON(`${CHECK_SERVICE}/check-result/${job.request_id}`, { signal });
        if (probe.observed()) return { url: origin, status: 'confirmed' };
        const summary = summaries(result, nodes);
        if (summary.complete) return { url: origin, status: summary.responded ? 'different-service' : summary.failed ? 'blocked' : 'unknown' };
      }
      return { url: origin, status: 'unknown', error: 'Проверка не завершилась вовремя.' };
    } catch (error) {
      return { url: origin, status: probe.observed() ? 'confirmed' : 'unknown', error: probe.observed() ? undefined : error.message };
    } finally { probe.dispose(); }
  }
  async function perform(network) {
    const signal = AbortSignal.any([AbortSignal.timeout(timeoutMs), lifecycle.signal]), errors = [];
    const sources = [{ source: 'default' }, ...discoveryInterfaces(network).map(item => ({ source: item.name, localAddress: item.address }))];
    const observedAddresses = (await Promise.all(sources.map(async source => {
      try {
        const result = await fetchJSON(IP_SERVICE, { signal, ...(source.localAddress ? { localAddress: source.localAddress } : {}) });
        if (isIP(result.ip) !== 4 || !isPublicAddress(result.ip)) throw new Error('Сервис вернул некорректный внешний IPv4.');
        return { ...source, address: result.ip };
      } catch (error) { errors.push(`Определение IP (${source.source}): ${error.message}`); return null; }
    }))).filter(Boolean);
    const observedIPv4 = observedAddresses.find(item => item.source === 'default')?.address || '';
    const directIPv4 = observedAddresses.find(item => item.localAddress)?.address || '';
    const externalPort = network.diagnostics?.router?.externalPort || network.port;
    const portValid = Number.isInteger(externalPort) && externalPort > 0 && externalPort <= 65535;
    const observedURL = observedIPv4 && portValid ? `http://${observedIPv4}:${externalPort}` : '';
    const directURL = directIPv4 && portValid ? `http://${directIPv4}:${externalPort}` : '';
    const routerIP = network.diagnostics?.router?.wanAddress;
    const routerURL = routerIP && isPublicAddress(routerIP) && portValid ? `http://${routerIP}:${externalPort}` : '';
    const configuredURL = network.configuredURL || (!Object.hasOwn(network, 'configuredURL') ? network.publicURL : '');
    const options = [...new Set([configuredURL, routerURL, directURL, network.ipv6URLs?.[0], !directURL ? observedURL || network.publicURL : ''].filter(Boolean))].slice(0, 4);
    const origins = (await Promise.all(options.map(publicOrigin))).filter(Boolean);
    const results = await Promise.all([...new Set(origins)].map(origin => probeOrigin(origin, signal)));
    const chosen = results.find(result => result.status === 'confirmed') || results[0];
    const status = chosen?.status || 'unknown';
    const message = status === 'confirmed' ? 'Сервер PerspectiveVTT ответил на внешнюю проверку.'
      : status === 'blocked' ? 'Внешний адрес найден, но проверка извне не смогла подключиться к игровому порту. VPN может показывать адрес своего сервера; также возможны CGNAT или закрытый входящий доступ.'
      : status === 'different-service' ? 'По этому адресу есть HTTP-ответ, но он не подтверждён вашим сервером PerspectiveVTT. Возможно, адрес ведёт на другой сервер или прокси.'
      : chosen ? 'Адрес найден, но внешняя проверка не завершилась. Приглашение можно передать игроку для проверки.'
      : 'Не удалось определить внешний адрес. Служба определения IP не ответила или не вернула публичный адрес.';
    return { status, selectedURL: chosen?.url || '', observedIPv4, directIPv4, observedAddresses, checkedAt: new Date(now()).toISOString(), message, providers: ['ipify.org', 'check-host.net'], results, errors };
  }
  return {
    issueProbe,
    observeProbe(path) {
      const match = /^\/api\/network-check\/([a-f0-9]{48})$/.exec(path), record = match && probes.get(match[1]);
      if (!record || record.expires <= now()) return false;
      record.observed = true; return true;
    },
    async check(network, { force = false } = {}) {
      if (lifecycle.signal.aborted) throw new Error('Внешняя проверка остановлена.');
      const key = JSON.stringify([network.port, network.publicURL, network.ipv6URLs, network.diagnostics?.router?.externalPort, network.diagnostics?.interfaces?.map(item => item.address)]);
      if (!force && cached?.key === key && now() - cached.at < cacheMs) return structuredClone(cached.value);
      if (pending && pendingKey === key) return structuredClone(await pending);
      pendingKey = key;
      const job = perform(network); pending = job;
      try { const value = await job; cached = { key, at: now(), value }; return structuredClone(value); }
      finally { if (pending === job) pending = null; }
    },
    close() { lifecycle.abort(); probes.clear(); },
  };
}
