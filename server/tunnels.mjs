import { spawn } from 'node:child_process';
import { statSync } from 'node:fs';
import { basename, delimiter, isAbsolute, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { serverOrigin } from '../src/network/invitations.js';

const missing = {
  tuna: 'Установи Tuna командой winget install --id yuccastream.tuna и перезапусти игру.',
  cloudflare: 'Установи cloudflared командой winget install --id Cloudflare.cloudflared и перезапусти игру.',
  vps: 'Установи клиент OpenSSH и перезапусти игру.',
};
const failed = {
  tuna: 'Tuna завершила работу. Войди в Tuna и проверь, нет ли другого активного туннеля.',
  cloudflare: 'Cloudflare завершил работу. Проверь доступность сервиса или выбери другой способ.',
  vps: 'Не удалось открыть SSH-туннель. Проверь ключ, доверие к серверу и порт на VPS.',
  login: 'Вход в Tuna не завершён. Повтори вход в браузере.',
};

export function installedClients(root, env) {
  const windows = process.platform === 'win32';
  const portable = basename(root) === 'app' && basename(resolve(root, '..')) === 'resources' && basename(resolve(root, '../..')) === 'game';
  const base = portable ? resolve(root, '../../..') : root;
  const dirs = (env.PATH || env.Path || '').split(delimiter).filter(d => isAbsolute(d));
  function find(name, custom) {
    const file = name + (windows ? '.exe' : '');
    const paths = custom ? [custom] : [
      ...(name === 'ssh' ? [] : [join(base, '.local', 'quick-tunnel', file)]),
      ...dirs.map(dir => join(dir, file)),
    ];
    return paths.find(path => {
      try { return isAbsolute(path) && statSync(path)?.isFile(); }
      catch { return false; }
    });
  }
  return { tuna: find('tuna', env.PVTT_TUNA), cloudflare: find('cloudflared', env.PVTT_CLOUDFLARED), vps: find('ssh', env.PVTT_SSH) };
}

export function tunnelCommand({ provider, ssh, remotePort, origin }, port) {
  const target = '127.0.0.1:' + port;
  if (provider === 'tuna') return { args: ['http', target, '--inspect=false', '--log=stdout', '--no-colors', '--https-redirect'] };
  if (provider === 'cloudflare') return { args: ['tunnel', '--no-autoupdate', '--url', 'http://' + target] };
  if (provider !== 'vps') throw new Error('Неизвестный способ подключения.');
  if (typeof ssh !== 'string' || !/^[a-z_][a-z0-9_.-]{0,62}@[a-z0-9][a-z0-9.-]{0,252}$/i.test(ssh)) throw new Error('Укажи SSH-адрес в формате пользователь@сервер.');
  if (!/^\d{1,5}$/.test(String(remotePort)) || +remotePort < 1024 || +remotePort > 65535) throw new Error('Укажи порт на VPS от 1024 до 65535.');
  try {
    origin = serverOrigin(origin);
    if (!origin.startsWith('https://')) throw new Error();
  } catch { throw new Error('Укажи HTTPS-адрес своего сайта без пути, пароля и параметров.'); }
  return { origin, args: ['-F', 'none', '-N', '-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
    '-o', 'ExitOnForwardFailure=yes', '-o', 'ConnectTimeout=12', '-o', 'ServerAliveInterval=20', '-o', 'ServerAliveCountMax=3',
    '-R', '127.0.0.1:' + remotePort + ':' + target, ssh] };
}

// Parse complete lines only. Never return the client's log to the browser.
export function tunnelOrigin(provider, line) {
  const pattern = provider === 'tuna' ? /https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)?\.2na\.am(?=[\s/|"]|$)/i
    : /https:\/\/[a-z0-9-]+\.trycloudflare\.com(?=[\s/|"]|$)/i;
  return line.match(pattern)?.[0] || '';
}

function checkSocket(origin, signal) {
  return new Promise(resolve => {
    const socket = new WebSocket(origin.replace(/^https:/, 'wss:') + '/socket', { origin, handshakeTimeout: 5500 });
    function finish(ok) {
      signal.removeEventListener('abort', abort);
      socket.terminate();
      resolve(ok);
    }
    const abort = () => finish(false);
    socket.once('error', abort);
    socket.once('open', () => finish(true));
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
}

export async function checkTunnel(origin, signal, issueProbe, http = fetch, socket = checkSocket) {
  const probe = issueProbe();
  const limit = AbortSignal.any([signal, AbortSignal.timeout(6000)]);
  try {
    const response = await http(origin + probe.path, { signal: limit, redirect: 'error', cache: 'no-store', credentials: 'omit' });
    await response.body?.cancel();
    return response.ok && probe.observed() && await socket(origin, limit);
  } catch { return false; }
  finally { probe.dispose(); }
}

export function createTunnels({ port, executables, verify, launch = spawn, timeout = 90000 }) {
  let active;
  const snapshot = () => ({ provider: active?.provider || '', origin: active?.origin || '' });
  function stop(reason = 'Операция отменена.') {
    const job = active;
    if (!job) return;
    active = null;
    job.controller.abort(new Error(reason));
    if (job.child.exitCode == null && !job.child.signalCode) job.child.kill();
  }
  async function run(provider, { args, origin }, lifetime) {
    if (active) throw new Error('Сначала отключи действующий туннель.');
    const file = executables[provider === 'login' ? 'tuna' : provider];
    if (!file) throw new Error(missing[provider === 'login' ? 'tuna' : provider]);
    let child;
    try { child = launch(file, args, { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch { throw new Error(failed[provider]); }
    const controller = new AbortController(), { signal } = controller;
    const job = active = { child, provider, controller, origin: '' };
    const cancel = () => { if (active === job) stop(); };
    lifetime?.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(() => {
      if (active === job) stop(provider === 'login' ? failed.login : 'Туннель не прошёл проверку HTTPS и WebSocket. Проверь сеть или выбери другой способ.');
    }, provider === 'login' ? 180000 : timeout);
    try {
      const result = await new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        child.once('error', () => { if (active === job) stop(failed[provider]); });
        child.once('exit', code => {
          if (active !== job) return;
          if (provider === 'login' && code === 0) { active = null; resolve(snapshot()); }
          else stop(failed[provider]);
        });
        if (lifetime?.aborted) return cancel();
        let candidate;
        async function check(url) {
          if (!url || signal.aborted || candidate === url) return;
          if (candidate) { stop('Адрес туннеля изменился. Создай ссылку заново.'); return; }
          candidate = url;
          while (!signal.aborted) {
            if (await verify(url, signal) && !signal.aborted) {
              job.origin = url; resolve(snapshot()); return;
            }
            await sleep(1400, null, { signal }).catch(() => {});
          }
        }
        if (origin) void check(origin);
        for (const stream of [child.stdout, child.stderr]) {
          let pending = '';
          stream.setEncoding('utf8');
          stream.on('data', chunk => {
            if (provider !== 'cloudflare' && provider !== 'tuna') return;
            const lines = (pending + chunk).split(/[\r\n]/);
            pending = lines.pop().slice(-2048);
            for (const line of lines) void check(tunnelOrigin(provider, line));
          });
        }
      });
      return result;
    } finally {
      clearTimeout(timer);
      lifetime?.removeEventListener('abort', cancel);
    }
  }
  return {
    snapshot, stop,
    start: async (options, signal) => run(options.provider, tunnelCommand(options, port), signal),
    login: signal => run('login', { args: ['login', '--web'] }, signal),
  };
}
