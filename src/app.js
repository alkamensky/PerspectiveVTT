import { startApplication } from './application.js';
import { bootstrapRoom } from './network/bootstrap.js';
import { useRoomStorage } from './storage.js';

// boot.js awaits this module, including asynchronous scene initialization.
const room = await bootstrapRoom();
if (room) useRoomStorage(room.storage);
await startApplication(room ? { initializeStorage: async () => {}, session: room.session, room } : {});
