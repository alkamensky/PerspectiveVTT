// Browser/headless entry point; the desktop app uses the same server lifecycle.
import { execFile } from 'node:child_process';
import { createLocalServer } from './server/local.mjs';

try {
  const service = await createLocalServer();
  console.log('PerspectiveVTT запущен: ' + service.url + '\nБиблиотека: ' + service.libraryPath);
  if (process.env.HOLLOWTABLE_OPEN_BROWSER === '1' && process.platform === 'win32') {
    execFile('powershell.exe', ['-NoProfile', '-Command', "Start-Process -FilePath '" + service.url + "'"], { windowsHide: true }, error => { if (error) console.warn('Открой игру в браузере: ' + service.url); });
  }
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => {
    try { await service.close(); process.exit(0); }
    catch (error) { console.error(error.message); process.exit(1); }
  });
} catch (error) {
  console.error(error.code === 'EADDRINUSE' ? 'Локальный порт занят. Закрой прежний процесс PerspectiveVTT.' : error.message);
  process.exitCode = 1;
}
