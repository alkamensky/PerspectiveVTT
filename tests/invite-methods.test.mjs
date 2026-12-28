import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLocalServer } from '../server/local.mjs';
import { createRoomServer } from '../server/rooms.mjs';
import { createExternalReachability } from '../server/reachability.mjs';
import { createTunnels, tunnelCommand, tunnelOrigin, checkTunnel } from '../server/tunnels.mjs';

const vps = { provider: 'vps', ssh: 'gm@host.example', remotePort: '18080', origin: 'https://table.example' };

test('only forward the game port, disable inspection and restrict SSH to loopback', () => {
  const cmd = provider => tunnelCommand({ provider }, 30002);
  assert.deepEqual(cmd('tuna').args.slice(0, 2), ['http', '127.0.0.1:30002']);
  assert.ok(cmd('tuna').args.includes('--inspect=false'));
  assert.ok(cmd('cloudflare').args.includes('http://127.0.0.1:30002'));
  const { args, origin } = tunnelCommand(vps, 30002);
  assert.equal(origin, vps.origin);
  for (const arg of ['-N', '-T', 'StrictHostKeyChecking=yes', 'BatchMode=yes', '-R', '127.0.0.1:18080:127.0.0.1:30002', vps.ssh]) assert.ok(args.includes(arg));
  for (const bad of [{ provider: 'other' }, { ssh: '-oProxyCommand=x' }, { ssh: 'user@host -L' }, { remotePort: '1:2' }, { remotePort: '65536' }, { origin: 'http://example.org' }, { origin: 'https://gm:secret@example.com' }, { origin: 'https://table.example/path' }]) {
    assert.throws(() => tunnelCommand({ ...vps, ...bad }, 30002));
  }
});
test('recognize provider addresses, never help pages, confusing suffixes or partial domains', () => {
  assert.equal(tunnelOrigin('cloudflare', 'INF | https://quick-game.trycloudflare.com  |'), 'https://quick-game.trycloudflare.com');
  assert.equal(tunnelOrigin('tuna', 'Forwarding https://play.1.2na.am -> 127.0.0.1:30000'), 'https://play.1.2na.am');
  for (const raw of ['https://tuna.am/docs', 'https://play.1.2na.am.example.org', 'https://play.1.2na.am@evil.test', 'http://play.1.2na.am']) assert.equal(tunnelOrigin('tuna', raw), '');
});
function fixture(settings = {}) {
  const children = [];
  function launch(file, args, options) {
    const child = Object.assign(new EventEmitter(), { file, args, options, stdout: new PassThrough(), stderr: new PassThrough(), kill() { this.killed = true; } });
    children.push(child);
    return child;
  }
  const service = createTunnels({ port: 30001, executables: { tuna: 'tuna', cloudflare: 'cloudflared', vps: 'ssh' }, launch, verify: async () => true, ...settings });
  return { children, service };
}
test('verify before sharing, handle split output, process exit, retry and stop', async () => {
  const { service, children } = fixture();
  const ready = service.start({ provider: 'tuna', port: 5173, binary: 'ignored' });
  assert.equal(children[0].file, 'tuna');
  assert.equal(children[0].options.shell, false);
  assert.equal(children[0].args[1], '127.0.0.1:30001');
  children[0].stdout.write('Forwarding https://table.');
  assert.equal(service.snapshot().origin, '');
  children[0].stdout.write('a.2na.am -> 127.0.0.1:30001\n');
  assert.equal((await ready).origin, 'https://table.a.2na.am');
  children[0].emit('exit', 1);
  assert.equal(service.snapshot().origin, '');
  const retry = service.start({ provider: 'cloudflare' });
  children[1].stderr.write('https://game.trycloudflare.com |\n');
  assert.equal((await retry).provider, 'cloudflare');
  service.stop();
  assert.ok(children[1].killed);
  assert.equal(service.snapshot().origin, '');
});
test('cancellation, bad network and missing programs do not leave a stale invitation', async () => {
  const { children, service } = fixture({ timeout: 55, verify: async () => false });
  await assert.rejects(service.start(vps), /HTTPS|WebSocket/);
  assert.ok(children[0].killed);
  const pending = service.start({ provider: 'cloudflare' });
  service.stop();
  await assert.rejects(pending, /отмен/i);
  assert.ok(children[1].killed);
  const login = service.login();
  children[2].emit('exit', 0);
  await login;
  assert.deepEqual(children[2].args, ['login', '--web']);
  const absent = fixture({ executables: {} });
  await assert.rejects(absent.service.start({ provider: 'tuna' }), /Tuna|tuna/);
  assert.equal(absent.children.length, 0);
});
test('probe requires this server to observe the request and a working WebSocket', async () => {
  let seen = false, sockets = 0, disposed = 0;
  const issueProbe = () => ({ path: '/api/network-check/check', observed: () => seen, dispose: () => disposed++ });
  const http = async (url, opts) => {
    assert.equal(url, vps.origin + '/api/network-check/check');
    assert.equal(opts.redirect, 'error');
    return new Response('{"ok":true}');
  };
  const verify = () => checkTunnel(vps.origin, new AbortController().signal, issueProbe, http, async () => ++sockets > 1);
  assert.equal(await verify(), false);
  assert.equal(sockets, 0);
  seen = true;
  assert.equal(await verify(), false);
  assert.equal(await verify(), true);
  assert.equal(disposed, 3);
});
test('tunnel controls are private to the GM, reject cross-site forms and unknown providers', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'pvtt-invitations-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const server = await createLocalServer({ env: { PORT: '0', ROOM_PORT: '0', ROOM_HOST: '127.0.0.1', HOLLOWTABLE_ASSETS: dir } });
  t.after(() => server.close());
  const post = (url, origin = server.url, type = 'application/json') => fetch(url + '/api/multiplayer/tunnel', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': type }, body: JSON.stringify({ action: 'start', provider: 'invalid' }),
  });
  assert.equal((await post(server.url, 'https://elsewhere.test')).status, 403);
  assert.equal((await post(server.url, server.url, 'text/plain')).status, 415);
  assert.equal((await post(server.url)).status, 400);
  assert.equal((await post('http://127.0.0.1:' + server.roomPort)).status, 404);
});
test('probe and WebSocket actually reach a loopback room, reject an unrelated room', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'pvtt-probe-'));
  const checks = createExternalReachability({ isPublicAddress: () => false });
  t.after(() => rm(dir, { recursive: true, force: true }));
  const server = await createRoomServer({ root: process.cwd(), directory: dir, port: 0, host: '127.0.0.1', observeProbe: checks.observeProbe });
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.port;
  assert.ok(await checkTunnel(base, AbortSignal.timeout(2000), checks.issueProbe));
  const other = createExternalReachability({ isPublicAddress: () => false });
  assert.equal(await checkTunnel(base, AbortSignal.timeout(2000), other.issueProbe), false);
  other.close(); checks.close();
});
