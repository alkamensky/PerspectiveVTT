import { startApplication } from './application.js';
import { bootstrapRoom } from './network/bootstrap.js';
import { useRoomStorage } from './storage.js';

// boot.js awaits this module, including asynchronous scene initialization.
const room = await bootstrapRoom();
if (room) {
  useRoomStorage(room.storage);
  // Browsers may freeze a page for Back/Forward instead of destroying it.
  window.addEventListener('pagehide', () => room.dispose(), { once: true });
  window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
}
await startApplication(room ? { initializeStorage: async () => {}, session: room.session, room } : {});
