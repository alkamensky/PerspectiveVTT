import { createSocket } from 'node:dgram';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { isIP } from 'node:net';
import { gateway4async } from 'default-gateway';

const exec = promisify(execFile);

// UDP connect asks the OS which local address it would route through; no packet is sent.
export async function routedIPv4() {
  return new Promise(resolve => {
    const socket = createSocket('udp4'); let done = false;
    const finish = address => { if (done) return; done = true; clearTimeout(timer); try { socket.close(); } catch {} resolve(address); };
    const timer = setTimeout(() => finish(''), 1000);
    socket.on('error', () => finish(''));
    try { socket.connect(80, '192.0.2.1', () => finish(socket.address().address)); } catch { finish(''); }
  });
}

export async function defaultIPv4Gateway() {
  if (process.platform !== 'win32') return (await gateway4async()).gateway;
  // The dependency uses WMIC on Windows, which is absent on many current installs.
  const command = "Get-NetRoute -AddressFamily IPv4 -DestinationPrefix '0.0.0.0/0' | Where-Object { $_.NextHop -ne '0.0.0.0' } | Sort-Object @{Expression={ $_.RouteMetric + $_.InterfaceMetric }} | Select-Object -First 1 -ExpandProperty NextHop";
  const { stdout } = await exec('powershell.exe', ['-NoProfile', '-Command', command], { windowsHide: true, timeout: 3500 });
  const address = stdout.trim();
  if (isIP(address) !== 4) throw new Error('Шлюз IPv4 не найден.');
  return address;
}
