import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createNatPmpClient } from '../server/natPmp.mjs';
import { createPortMapper } from '../server/portMapping.mjs';
import { createHosting } from '../server/hosting.mjs';
import { createFirewallAccess } from '../server/firewall.mjs';

function sockets(handler) {
  const requests = [], instances = [];
  const socketFactory = () => {
    const socket = new EventEmitter(); instances.push(socket);
    socket.connect = (port, host, ready) => { assert.equal(port, 5351); assert.equal(host, '192.168.1.1'); queueMicrotask(ready); };
    socket.send = (packet, done) => { requests.push(Buffer.from(packet)); handler?.(socket, packet); done(); };
    socket.close = () => { socket.closed = true; };
    return socket;
  };
  return { requests, instances, socketFactory };
}

test('NAT-PMP requests TCP mapping, records the granted port and lease, and deletes that mapping', async () => {
  const fake = sockets((socket, packet) => {
    const reply = Buffer.alloc(packet[1] ? 16 : 12); reply[1] = packet[1] + 128;
    if (!packet[1]) Buffer.from([8, 8, 4, 4]).copy(reply, 8);
    else { reply.writeUInt16BE(packet.readUInt16BE(4), 8); reply.writeUInt16BE(45000, 10); reply.writeUInt32BE(packet.readUInt32BE(8) ? 600 : 0, 12); }
    queueMicrotask(() => { socket.emit('message', Buffer.from([0])); socket.emit('message', reply); });
  });
  const client = createNatPmpClient({ gateway: '192.168.1.1', socketFactory: fake.socketFactory });
  assert.equal(await client.externalIp(), '8.8.4.4');
  await client.portMapping({ private: 30000, public: 30000, ttl: 1200 });
  assert.equal(client.info().externalPort, 45000); assert.equal(client.info().leaseSeconds, 600);
  assert.equal(fake.requests[1][1], 2); assert.equal(fake.requests[1].readUInt16BE(4), 30000);
  await client.portUnmapping({ private: 30000, public: 30000 });
  assert.equal(fake.requests[2].readUInt16BE(6), 45000); assert.equal(fake.requests[2].readUInt32BE(8), 0);
  assert.ok(fake.instances.every(socket => socket.closed)); await client.destroy();
});

test('NAT-PMP timeout and cancellation close sockets and do not leave retry timers active', async () => {
  const fake = sockets(), client = createNatPmpClient({ gateway: '192.168.1.1', timeout: 10, socketFactory: fake.socketFactory });
  await assert.rejects(client.externalIp(), /не ответил/);
  const waiting = client.externalIp(); await client.destroy(); await assert.rejects(waiting, /остановлен/);
  assert.ok(fake.instances.every(socket => socket.closed));
});

test('router mapping falls back from NAT-PMP to UPnP and reports the router actually used', async () => {
  const calls = [];
  const fake = (name, ip, failure = false) => ({
    async externalIp() { calls.push(name + ':ip'); return ip; },
    async portMapping() { calls.push(name + ':map'); if (failure) throw new Error('PMP refused'); },
    async portUnmapping() { calls.push(name + ':unmap'); }, async destroy() { calls.push(name + ':destroy'); },
    info() { return { wanAddress: ip, externalPort: name === 'upnp' ? 30000 : 45000 }; },
  });
  const client = createPortMapper({ getGateway: async () => '192.168.1.1', pmpFactory: () => fake('pmp', '8.8.8.8', true), upnpFactory: () => fake('upnp', '9.9.9.9') });
  assert.equal(await client.externalIp(), '8.8.8.8'); await client.portMapping({});
  assert.equal(client.info().protocol, 'UPnP'); assert.equal(client.info().wanAddress, '9.9.9.9');
  await client.portUnmapping({}); assert.ok(calls.includes('upnp:unmap')); assert.equal(calls.includes('pmp:unmap'), false); await client.destroy();
});

test('invitation uses the port actually granted by the router and LAN ordering follows the OS route', async () => {
  const hosting = createHosting({ port: 30000, routedAddress: '10.8.0.2', interfaces: () => ({ eth: [{ address: '192.168.1.20', family: 'IPv4' }], tun: [{ address: '10.8.0.2', family: 'IPv4' }] }), createClient: () => ({
    async externalIp() { return '8.8.8.8'; }, async portMapping() {}, async portUnmapping() {}, async destroy() {},
    info() { return { wanAddress: '8.8.8.8', externalPort: 45000, leaseSeconds: 600, protocol: 'NAT-PMP' }; },
  }) });
  assert.equal(hosting.snapshot().lanURLs[0], 'http://10.8.0.2:30000');
  assert.equal((await hosting.configure()).publicURL, 'http://8.8.8.8:45000'); await hosting.close();
});

test('a private NAT-PMP WAN does not mask a public UPnP router on another interface', async () => {
  const mapped = [];
  const adapter = (name, ip) => ({ async externalIp() { return ip; }, async portMapping() { mapped.push(name); }, async portUnmapping() {}, async destroy() {}, info() { return { wanAddress: ip }; } });
  const client = createPortMapper({ publicAddress: ip => ip === '8.8.8.8', getGateway: async () => '192.168.1.1', pmpFactory: () => adapter('pmp', '100.64.1.2'), upnpFactory: () => adapter('upnp', '8.8.8.8') });
  assert.equal(await client.externalIp(), '8.8.8.8'); await client.portMapping({});
  assert.deepEqual(mapped, ['upnp']); await client.destroy();
});

test('Windows access is configured for the actual game port once; denial is reported without claiming success', async () => {
  const calls = [], access = createFirewallAccess({ port: 30000, platform: 'win32', nodePath: 'C:\\Node\\node.exe', run: async (...args) => { calls.push(args); } });
  await Promise.all([access.ensure(), access.ensure()]); await access.ensure();
  assert.equal(calls.length, 1); assert.equal(access.snapshot().status, 'allowed');
  assert.ok(calls[0][1].includes('-AllowRunning')); assert.ok(calls[0][1].includes('30000'));
  const denied = createFirewallAccess({ port: 30000, platform: 'win32', run: async () => { throw new Error('UAC cancelled'); } });
  assert.equal((await denied.ensure()).status, 'unconfirmed');
  const otherOS = createFirewallAccess({ port: 30000, platform: 'linux', run: async () => { throw new Error('must not run'); } });
  assert.equal((await otherOS.ensure()).status, 'system');
});
