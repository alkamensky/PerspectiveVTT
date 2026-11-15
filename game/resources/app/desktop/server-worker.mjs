import { createLocalServer } from '../server/local.mjs';

const parent = process.parentPort;
if (!parent) throw new Error('Desktop server requires an Electron utility process.');
let service;
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  try { await service?.close(); process.exit(0); }
  catch (error) { console.error(error); process.exit(1); }
}
parent.on('message', ({ data }) => { if (data?.type === 'stop') void stop(); });
parent.on('close', () => void stop());
try {
  service = await createLocalServer();
  parent.postMessage({ type: 'ready', url: service.url, libraryPath: service.libraryPath,
    roomPort: service.roomPort, roomStartupError: service.roomStartupError });
} catch (error) {
  parent.postMessage({ type: 'failed', message: error.message, code: error.code });
  process.exit(1);
}
