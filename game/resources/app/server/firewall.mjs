import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const exec = promisify(execFile);

export function createFirewallAccess({ port, platform = process.platform, nodePath = process.execPath, run = exec } = {}) {
  let pending, result = { status: platform === 'win32' ? 'idle' : 'system', message: '' };
  return {
    snapshot: () => ({ ...result }),
    async ensure() {
      if (platform !== 'win32' || result.status === 'allowed') return { ...result };
      if (pending) return pending;
      pending = (async () => {
        result = { status: 'requesting', message: 'Windows может запросить разрешение на входящие подключения.' };
        try {
          await run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', fileURLToPath(new URL('../scripts/configure-direct-windows.ps1', import.meta.url)), '-Port', String(port), '-NodePath', nodePath, '-AllowRunning'], { windowsHide: true, timeout: 120000, maxBuffer: 65536 });
          result = { status: 'allowed', message: `Правило Windows для TCP ${port} настроено.` };
        } catch {
          result = { status: 'unconfirmed', message: `Разрешение Windows для TCP ${port} не получено. Если появлялся запрос, разреши подключение и повтори открытие доступа.` };
        }
        return { ...result };
      })().finally(() => { pending = null; });
      return pending;
    },
  };
}
