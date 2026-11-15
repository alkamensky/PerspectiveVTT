import { createSocket } from 'node:dgram';
import { isIP } from 'node:net';

// NAT-PMP exchanges go only to the local default gateway, UDP 5351.
export function createNatPmpClient({ gateway, timeout = 1200, socketFactory = () => createSocket('udp4') }) {
  if (isIP(gateway) !== 4) throw new Error('Некорректный адрес шлюза NAT-PMP.');
  let wanAddress = '', externalPort = null, leaseSeconds = null, closed = false;
  const cancellations = new Set();
  function query(opcode, { internal = 0, external = 0, ttl = 0 } = {}) {
    if (closed) return Promise.reject(new Error('NAT-PMP остановлен.'));
    return new Promise((resolve, reject) => {
      const socket = socketFactory(); let done = false;
      const timers = [];
      const finish = (error, data) => {
        if (done) return; done = true;
        for (const timer of timers) clearTimeout(timer);
        cancellations.delete(cancel); try { socket.close(); } catch {}
        error ? reject(error) : resolve(data);
      };
      const cancel = () => finish(new Error('NAT-PMP остановлен.')); cancellations.add(cancel);
      const packet = Buffer.alloc(opcode ? 12 : 2); packet[1] = opcode;
      if (opcode) { packet.writeUInt16BE(internal, 4); packet.writeUInt16BE(external, 6); packet.writeUInt32BE(ttl, 8); }
      socket.on('error', error => finish(error));
      socket.on('message', reply => {
        if (reply.length < 8 || reply[0] !== 0 || reply[1] !== opcode + 128) return;
        const code = reply.readUInt16BE(2);
        if (code) { finish(new Error(`NAT-PMP: роутер отказал, код ${code}.`)); return; }
        if (!opcode) {
          if (reply.length < 12) return;
          finish(null, { address: [...reply.subarray(8, 12)].join('.') }); return;
        }
        if (reply.length < 16 || reply.readUInt16BE(8) !== internal) return;
        const granted = reply.readUInt16BE(10), lease = reply.readUInt32BE(12);
        if (ttl && (!granted || !lease)) { finish(new Error('NAT-PMP не выдал рабочую аренду порта.')); return; }
        finish(null, { port: granted, lease });
      });
      timers.push(setTimeout(() => finish(new Error('NAT-PMP: роутер не ответил.')), timeout));
      socket.connect(5351, gateway, () => {
        if (done) return;
        const send = () => { if (!done) socket.send(packet, error => { if (error) finish(error); }); };
        send(); timers.push(setTimeout(send, 250), setTimeout(send, 750));
      });
    });
  }
  return {
    async externalIp() { wanAddress = (await query(0)).address; return wanAddress; },
    async portMapping(options) {
      const internal = typeof options.private === 'object' ? options.private.port : options.private;
      const result = await query(2, { internal, external: externalPort || options.public, ttl: options.ttl });
      externalPort = result.port; leaseSeconds = result.lease;
    },
    async portUnmapping(options) {
      const internal = typeof options.private === 'object' ? options.private.port : options.private;
      await query(2, { internal, external: externalPort || options.public, ttl: 0 });
    },
    info() { return { protocol: 'NAT-PMP', gateway, wanAddress, externalPort, leaseSeconds }; },
    async destroy() { closed = true; for (const cancel of [...cancellations]) cancel(); },
  };
}
