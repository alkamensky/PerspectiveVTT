import test from 'node:test';
import assert from 'node:assert/strict';
import { createHosting, isLocalSetupRequest, isPublicIPv4, isPublicIPv6 } from '../server/hosting.mjs';
import { createUPnPClient } from '../server/upnp.mjs';
import { serverOrigin, invitationURL } from '../src/network/invitations.js';

const interfaces = () => ({ ethernet: [{ family: 'IPv4', internal: false, address: '192.168.1.20' }], vpn: [{ family: 'IPv4', internal: false, address: '10.8.0.2' }], loopback: [{ family: 'IPv4', internal: true, address: '127.0.0.1' }] });
function fixture(ip = '8.8.8.8') {
  const calls = [];
  const createClient = () => ({
    async externalIp() { calls.push('ip'); return ip; },
    async portMapping(options) { calls.push(options); },
    async portUnmapping(options) { calls.push({ unmap: options.public }); },
    async destroy() { calls.push('destroy'); },
  });
  return { calls, createClient };
}

test('ZeroTier remains a local invitation alongside normal public hosting', async () => {
  const f = fixture(); let externalCalls = 0;
  const hosting = createHosting({ port: 30000, interfaces: () => ({ ...interfaces(), 'ZeroTier One [network]': [{ family: 'IPv4', internal: false, address: '10.147.1.3' }] }), createClient: f.createClient, externalCheck: async () => { externalCalls++; return { status: 'blocked', results: [] }; } });
  try {
    const result = await hosting.configure();
    assert.equal(result.status, 'mapped');
    assert.deepEqual(result.zeroTierURLs, ['http://10.147.1.3:30000']); assert.equal(result.publicURL, 'http://8.8.8.8:30000');
    assert.equal(result.lanURLs.includes('http://10.147.1.3:30000'), true);
    assert.equal(result.externalCheck.status, 'blocked'); assert.equal(f.calls.some(item => item.protocol === 'TCP'), true); assert.equal(externalCalls, 1);
  } finally { await hosting.close(); }
});

test('a configured external address remains available with ZeroTier, and an unassigned adapter is ignored', async () => {
  const f = fixture();
  const zt = () => ({ ...interfaces(), 'ZeroTier One': [{ family: 'IPv4', internal: false, address: '10.147.1.3' }] });
  const configured = createHosting({ port: 30000, publicURL: 'https://game.example.org', interfaces: zt, createClient: f.createClient });
  try { const result = await configured.configure(); assert.deepEqual(result.zeroTierURLs, ['http://10.147.1.3:30000']); assert.equal(result.publicURL, 'https://game.example.org'); } finally { await configured.close(); }
  const unassigned = createHosting({ port: 30000, interfaces: () => ({ ...interfaces(), 'ZeroTier One': [{ family: 'IPv4', internal: false, address: '169.254.1.2' }] }), createClient: f.createClient });
  try { assert.equal((await unassigned.configure()).status, 'mapped'); assert.deepEqual(unassigned.snapshot().zeroTierURLs, []); } finally { await unassigned.close(); }
});

test('hosting starts in LAN mode without touching the router; UPnP opens only the room TCP port and closes its lease', async () => {
  const f = fixture(), hosting = createHosting({ port: 5180, interfaces, createClient: f.createClient });
  assert.deepEqual(hosting.snapshot().lanURLs, ['http://192.168.1.20:5180', 'http://10.8.0.2:5180']);
  assert.equal(hosting.snapshot().publicURL, ''); assert.deepEqual(f.calls, []);
  const [a, b] = await Promise.all([hosting.configure(), hosting.configure()]);
  assert.equal(a.status, 'mapped'); assert.equal(b.publicURL, 'http://8.8.8.8:5180');
  assert.match(a.message, /не проверена/);
  assert.equal(f.calls.filter(c => c.protocol === 'TCP').length, 1);
  assert.equal(f.calls[1].private, 5180); assert.equal(f.calls[1].ttl, 1200);
  await hosting.close();
  assert.deepEqual(f.calls.slice(-2), [{ unmap: 5180 }, 'destroy']);
});

test('a private WAN still attempts port mapping without advertising it as a public internet address', async () => {
  for (const ip of ['100.64.2.3', '10.0.0.2', '192.168.1.2', '172.31.1.2', '127.0.0.1', '0.0.0.0']) {
    const f = fixture(ip), hosting = createHosting({ port: 5180, interfaces, createClient: f.createClient });
    const result = await hosting.configure();
    assert.equal(result.status, 'private', ip); assert.equal(result.publicURL, '');
    assert.equal(f.calls.some(c => c.protocol), true); assert.equal(result.diagnostics.upnpMapped, true); await hosting.close();
  }
  const f = fixture(), local = createHosting({ port: 5180, host: '127.0.0.1', interfaces, createClient: f.createClient });
  assert.equal((await local.configure()).localOnly, true); assert.deepEqual(f.calls, []); await local.close();
  assert.equal(isPublicIPv4('100.128.1.2'), true);
});

test('global IPv6 provides direct invitations despite private WAN; IPv4-only bindings never advertise IPv6', async () => {
  const dualInterfaces = () => ({ ...interfaces(), ethernet6: [{ family: 'IPv6', internal: false, address: '2a01:1234:5678::2' }, { family: 'IPv6', internal: false, address: 'fe80::1' }, { family: 'IPv6', internal: false, address: 'fd00::2' }] });
  const f = fixture('100.64.2.3'), hosting = createHosting({ port: 30000, interfaces: dualInterfaces, createClient: f.createClient });
  const result = await hosting.configure();
  assert.equal(result.publicURL, 'http://[2a01:1234:5678::2]:30000'); assert.equal(result.ipv6URLs.length, 1);
  assert.equal(new URL(invitationURL(result.publicURL, 'room', 'secret')).hostname, '[2a01:1234:5678::2]');
  assert.equal(isPublicIPv6('2001:db8::1'), false); assert.equal(isPublicIPv6('::1'), false);
  await hosting.close();
  const ipv4 = createHosting({ port: 30000, host: '0.0.0.0', interfaces: dualInterfaces, createClient: f.createClient });
  assert.deepEqual(ipv4.snapshot().ipv6URLs, []); await ipv4.close();
});

test('routers requiring permanent leases retry only on the relevant error and clean up on shutdown', async () => {
  const f = fixture(); let count = 0;
  const hosting = createHosting({ port: 5180, interfaces, createClient: () => ({ ...f.createClient(), async portMapping(options) { f.calls.push({ ...options }); if (++count === 1) throw new Error('725: only supports permanent lease times'); } }) });
  const result = await hosting.configure();
  assert.equal(result.status, 'mapped'); assert.equal(result.diagnostics.lease, 'permanent');
  assert.deepEqual(f.calls.filter(c => c.protocol).map(c => c.ttl), [1200, 0]);
  await hosting.close(); assert.ok(f.calls.some(c => c.unmap === 5180));
});

test('UPnP selects a responding public-WAN router and keeps its internal interface for mapping and deletion', async () => {
  const calls = [];
  const client = createUPnPClient({ publicAddress: isPublicIPv4, discover: async () => [{ location: 'http://192.168.1.1/root.xml', localAddress: '192.168.1.20' }, { location: 'http://10.1.1.1/root.xml', localAddress: '10.1.1.2' }], createDevice: location => ({ async run(action, args) {
    calls.push({ location, action, args });
    if (action === 'GetExternalIPAddress') return { 'u:GetExternalIPAddressResponse': { NewExternalIPAddress: location.includes('192.168') ? '100.64.1.2' : '8.8.8.8' } };
    return {};
  } }) });
  assert.equal(await client.externalIp(), '8.8.8.8');
  await client.portMapping({ public: 30000, private: 30000, ttl: 1200 });
  await client.portUnmapping({ public: 30000 });
  const mapping = calls.find(c => c.action === 'AddPortMapping');
  assert.equal(mapping.location, 'http://10.1.1.1/root.xml'); assert.equal(Object.fromEntries(mapping.args).NewInternalClient, '10.1.1.2');
  assert.equal(calls.find(c => c.action === 'DeletePortMapping').location, mapping.location);
  await client.destroy();
});

test('diagnostic snapshot contains interfaces and UPnP error but no credentials or campaign data', async () => {
  const f = fixture(), hosting = createHosting({ port: 5180, interfaces, createClient: () => ({ ...f.createClient(), async externalIp() { throw new Error('Router did not respond'); } }) });
  const snapshot = await hosting.configure();
  assert.equal(snapshot.diagnostics.lastError, 'Router did not respond');
  assert.equal(snapshot.diagnostics.interfaces[0].name, 'ethernet');
  for (const key of ['key', 'token', 'inviteToken', 'project', 'members']) assert.equal(key in snapshot, false);
  await hosting.close();
});

test('configured tunnels bypass UPnP and a router failure leaves LAN playable', async () => {
  const f = fixture(), configured = createHosting({ port: 5180, publicURL: 'https://game.example.org', interfaces, createClient: f.createClient });
  assert.equal((await configured.configure()).publicURL, 'https://game.example.org'); assert.deepEqual(f.calls, []); await configured.close();
  const failed = createHosting({ port: 5180, interfaces, createClient: () => ({ ...f.createClient(), async portMapping() { throw new Error('UPnP disabled'); } }) });
  const result = await failed.configure(); assert.equal(result.status, 'error'); assert.equal(result.publicURL, ''); assert.equal(result.lanURLs.length, 2); await failed.close();
});

test('failed lease renewal removes the internet address while retaining LAN access', async () => {
  const f = fixture(); let maps = 0;
  const hosting = createHosting({ port: 5180, interfaces, renewMs: 5, createClient: () => ({ ...f.createClient(), async portMapping() { if (++maps > 1) throw new Error('Router disconnected'); } }) });
  try {
    await hosting.configure();
    for (let i = 0; i < 20 && hosting.snapshot().status !== 'error'; i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(hosting.snapshot().status, 'error'); assert.equal(hosting.snapshot().publicURL, '');
    assert.equal(hosting.snapshot().lanURLs.length, 2);
  } finally { await hosting.close(); }
});

test('setup credentials and router mutations accept only the private local origin', () => {
  const req = { headers: { host: '127.0.0.1:5173', origin: 'http://127.0.0.1:5173' }, socket: { remoteAddress: '127.0.0.1' } };
  assert.equal(isLocalSetupRequest(req), true);
  for (const headers of [{ host: 'evil.example:5173' }, { origin: 'https://evil.example' }, { 'sec-fetch-site': 'cross-site' }, { host: 'invalid:bad:host' }]) assert.equal(isLocalSetupRequest({ ...req, headers: { ...req.headers, ...headers } }), false);
  assert.equal(isLocalSetupRequest({ ...req, socket: { remoteAddress: '192.168.1.5' } }), false);
});

test('invitation keeps the secret in the fragment and rejects malformed external addresses', () => {
  const url = new URL(invitationURL('https://game.example.org/', 'room123', 'secret'));
  assert.equal(url.searchParams.get('room'), 'room123'); assert.equal(url.search.includes('secret'), false); assert.equal(url.hash, '#invite=secret');
  assert.equal(invitationURL('', 'room', 'secret'), '');
  assert.equal(invitationURL('http://192.168.1.20:5180', 'room', ''), '');
  for (const value of ['javascript:alert(1)', 'https://user:pass@example.org', 'https://example.org/path', 'https://example.org/?room=old', 'https://example.org/#key']) assert.throws(() => serverOrigin(value));
});

test('documentation IPs cannot become public addresses or invitations, including configured addresses', async () => {
  for (const ip of ['192.0.2.10', '198.51.100.20', '203.0.113.24']) {
    assert.equal(isPublicIPv4(ip), false);
    assert.throws(() => serverOrigin(`http://${ip}:30000`), /TEST-NET/);
    assert.throws(() => invitationURL(`http://${ip}:30000`, 'room', 'secret'), /TEST-NET/);
    const hosting = createHosting({ port: 30000, publicURL: `http://${ip}:30000`, interfaces });
    assert.equal(hosting.snapshot().publicURL, ''); assert.match(hosting.snapshot().message, /TEST-NET/); await hosting.close();
  }
  assert.equal(isPublicIPv4('203.0.114.24'), true);
  assert.equal(serverOrigin('http://192.168.1.20:30000'), 'http://192.168.1.20:30000');
});
