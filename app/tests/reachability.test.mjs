import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createExternalReachability, discoveryInterfaces } from '../server/reachability.mjs';
import { createHosting, isPublicIPv4, isPublicIPv6 } from '../server/hosting.mjs';
import { createRoomServer } from '../server/rooms.mjs';

const isPublicAddress = address => isPublicIPv4(address) || isPublicIPv6(address);
const network = () => ({ port: 30000, publicURL: '', ipv6URLs: [], diagnostics: { router: { wanAddress: '100.64.1.2', externalPort: 30000 } }, key: 'OWNER_KEY_MUST_STAY_LOCAL', inviteToken: 'INVITE_MUST_STAY_LOCAL', project: { secret: 'CAMPAIGN_MUST_STAY_LOCAL' } });

test('IP discovery binds to physical interfaces and excludes known VPN adapters', () => {
  const input = network();
  input.diagnostics.routedAddress = '172.19.0.1';
  input.diagnostics.interfaces = [
    { name: 'Throne', family: 'IPv4', address: '172.19.0.1' },
    { name: 'ZeroTier One', family: 'IPv4', address: '10.147.1.3' },
    { name: 'Radmin VPN', family: 'IPv4', address: '26.1.2.3' },
    { name: 'Wi-Fi', family: 'IPv4', address: '192.168.1.100' },
    { name: 'Ethernet', family: 'IPv4', address: '169.254.1.2' },
  ];
  assert.deepEqual(discoveryInterfaces(input).map(item => item.address), ['192.168.1.100']);
});

test('a VPN exit IP is recorded but not advertised when physical-source discovery finds another IP', async () => {
  const input = network(), checked = [];
  input.configuredURL = ''; input.publicURL = 'http://8.8.8.8:30000';
  input.diagnostics.interfaces = [{ name: 'Wi-Fi', family: 'IPv4', address: '192.168.1.100' }];
  const checker = createExternalReachability({ isPublicAddress, wait: async () => {}, fetchJSON: async (value, options) => {
    const url = new URL(value);
    if (url.hostname === 'api.ipify.org') return { ip: options.localAddress ? '9.9.9.9' : '8.8.8.8' };
    if (url.pathname === '/check-http') { checked.push(new URL(url.searchParams.get('host')).origin); return { ok: 1, request_id: 'job1', nodes: { node1: [] } }; }
    return { node1: [[0, .1, 'Connection refused', null]] };
  } });
  try {
    const result = await checker.check(input);
    assert.equal(result.observedIPv4, '8.8.8.8'); assert.equal(result.directIPv4, '9.9.9.9');
    assert.equal(result.selectedURL, 'http://9.9.9.9:30000'); assert.equal(result.status, 'blocked');
    assert.deepEqual(checked, ['http://9.9.9.9:30000']);
  } finally { checker.close(); }
});

function fixture({ mode = 'confirmed', ip = '8.8.8.8', extra = {} } = {}) {
  const calls = [], paths = []; let checker;
  checker = createExternalReachability({ isPublicAddress, pollMs: 0, maxPolls: 2, wait: async () => {}, fetchJSON: async value => {
    const url = new URL(value); calls.push(value);
    if (url.hostname === 'api.ipify.org') return { ip };
    if (url.pathname === '/check-http') {
      const target = new URL(url.searchParams.get('host')); paths.push(target.pathname);
      if (mode === 'confirmed') assert.equal(checker.observeProbe(target.pathname), true);
      return { ok: 1, request_id: 'job123', nodes: { node1: [], node2: [] } };
    }
    return mode === 'pending' ? { node1: null, node2: null }
      : mode === 'other' ? { node1: [[1, .1, 'OK', '200']], node2: [[1, .1, 'OK', '200']] }
      : { node1: [[0, .1, 'Connection refused', null]], node2: [[0, .1, 'Connection timed out', null]] };
  }, ...extra });
  return { checker, calls, paths };
}

test('external discovery sends no game data and confirmation requires this process to observe its expiring probe', async () => {
  const f = fixture(), result = await f.checker.check(network());
  assert.equal(result.observedIPv4, '8.8.8.8'); assert.equal(result.selectedURL, 'http://8.8.8.8:30000'); assert.equal(result.status, 'confirmed');
  assert.equal(f.checker.observeProbe(f.paths[0]), false); // disposed after the check
  for (const secret of ['OWNER_KEY_MUST_STAY_LOCAL', 'INVITE_MUST_STAY_LOCAL', 'CAMPAIGN_MUST_STAY_LOCAL']) assert.equal(f.calls.join('\n').includes(secret), false);
  assert.equal(JSON.stringify(result).includes('/api/network-check/'), false);
  assert.equal(new URL(f.calls[1]).searchParams.get('max_nodes'), '2');
  f.checker.close();
});

test('HTTP 200 from another service is not a successful game-server check', async () => {
  const f = fixture({ mode: 'other' }), result = await f.checker.check(network());
  assert.equal(result.status, 'different-service'); assert.equal(result.selectedURL, 'http://8.8.8.8:30000'); f.checker.close();
});

test('refused connections report blocked, pending nodes report unknown, and both retain a discovered public address', async () => {
  for (const [mode, expected] of [['blocked', 'blocked'], ['pending', 'unknown']]) {
    const f = fixture({ mode }), result = await f.checker.check(network());
    assert.equal(result.status, expected); assert.equal(result.observedIPv4, '8.8.8.8'); assert.equal(result.selectedURL, 'http://8.8.8.8:30000'); f.checker.close();
  }
});

test('private addresses are never submitted to external checking nodes', async () => {
  const f = fixture({ ip: '127.0.0.1' }), input = network(); input.publicURL = 'http://192.168.1.20:30000';
  const result = await f.checker.check(input);
  assert.equal(result.status, 'unknown'); assert.equal(result.selectedURL, ''); assert.equal(f.calls.length, 1); f.checker.close();
});

test('documentation IPs returned by a service are rejected without making remote probe requests', async () => {
  for (const ip of ['192.0.2.10', '198.51.100.20', '203.0.113.24']) {
    const f = fixture({ ip }), result = await f.checker.check(network());
    assert.equal(result.observedIPv4, ''); assert.equal(result.selectedURL, ''); assert.equal(result.status, 'unknown'); assert.equal(f.calls.length, 1); f.checker.close();
  }
});

test('a provider failure preserves the router-derived public URL without claiming that it is reachable', async () => {
  const checker = createExternalReachability({ isPublicAddress, fetchJSON: async () => { throw new Error('Service unavailable'); } });
  const input = network(); input.publicURL = 'http://9.9.9.9:30000';
  const result = await checker.check(input);
  assert.equal(result.status, 'unknown'); assert.equal(result.selectedURL, input.publicURL); assert.match(result.errors[0], /Service unavailable/); checker.close();
});

test('checks are cached briefly, deduplicated and explicitly refreshable', async () => {
  const f = fixture();
  const [first, second] = await Promise.all([f.checker.check(network()), f.checker.check(network())]);
  assert.deepEqual(first, second); assert.equal(f.calls.length, 2);
  await f.checker.check(network()); assert.equal(f.calls.length, 2);
  await f.checker.check(network(), { force: true }); assert.equal(f.calls.length, 4);
  f.checker.close(); await assert.rejects(f.checker.check(network()), /остановлена/);
});

test('invalid checker jobs and a hostname resolving to private addresses cannot produce a confirmed result', async () => {
  const checker = createExternalReachability({ isPublicAddress, wait: async () => {}, lookupAddresses: async () => [{ address: '127.0.0.1' }], fetchJSON: async value => new URL(value).hostname === 'api.ipify.org' ? { ip: '8.8.8.8' } : { ok: 1, request_id: '../escape', nodes: { node1: [] } } });
  const input = network(); input.publicURL = 'http://private.example.org:30000';
  const result = await checker.check(input);
  assert.equal(result.status, 'unknown'); assert.equal(result.results.length, 1); assert.equal(result.selectedURL, 'http://8.8.8.8:30000'); checker.close();
});

test('the discovered IP populates a private-WAN host while keeping blocked and confirmed states separate', async () => {
  for (const mode of ['blocked', 'confirmed']) {
    const f = fixture({ mode });
    const hosting = createHosting({ port: 30000, interfaces: () => ({ eth: [{ family: 'IPv4', internal: false, address: '192.168.1.20' }] }), externalCheck: (input, options) => f.checker.check(input, options), createClient: () => ({ async externalIp() { return '100.64.1.2'; }, async portMapping() {}, async portUnmapping() {}, async destroy() {} }) });
    try {
      const result = await hosting.configure(); assert.equal(result.publicURL, 'http://8.8.8.8:30000');
      assert.equal(result.externalCheck.status, mode); assert.equal(result.diagnostics.externalReachability, mode);
    } finally { f.checker.close(); await hosting.close(); }
  }
});

test('an actual room server accepts only a live probe and exposes no campaign through the probe endpoint', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'hollowtable-probe-'));
  let service, base, checker, probePath;
  checker = createExternalReachability({ isPublicAddress, wait: async () => {}, fetchJSON: async value => {
    const url = new URL(value);
    if (url.hostname === 'api.ipify.org') return { ip: '8.8.8.8' };
    const target = new URL(url.searchParams.get('host')); probePath = target.pathname;
    assert.equal((await fetch(base + probePath, { method: 'POST' })).status, 404);
    const response = await fetch(base + probePath); assert.equal(response.status, 200); assert.deepEqual(await response.json(), { ok: true });
    return { ok: 1, request_id: 'job123', nodes: { node1: [] } };
  } });
  t.after(async () => { checker.close(); await service?.close(); assert.ok(resolve(directory).startsWith(resolve(tmpdir()) + sep)); await rm(directory, { recursive: true, force: true }); });
  service = await createRoomServer({ root: fileURLToPath(new URL('../', import.meta.url)), directory, port: 0, host: '127.0.0.1', observeProbe: path => checker.observeProbe(path) });
  base = `http://127.0.0.1:${service.port}`;
  const result = await checker.check(network());
  assert.equal(result.status, 'confirmed', JSON.stringify(result));
  assert.equal((await fetch(base + probePath)).status, 404);
  assert.equal((await fetch(base + '/api/network-check/' + 'a'.repeat(48))).status, 404);
});
