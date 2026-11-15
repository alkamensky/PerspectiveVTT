import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { createRoomServer } from './server/rooms.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const service = await createRoomServer({ root, directory: process.env.HOLLOWTABLE_ROOMS || resolve(root, '..', 'rooms'), port: Number(process.env.ROOM_PORT || 30000), host: process.env.ROOM_HOST || '::', publicURL: process.env.PUBLIC_URL || '', adminKey: process.env.HOLLOWTABLE_ROOM_KEY || '' });
console.log(`Сервер комнат PerspectiveVTT: порт ${service.port}\nКлюч владельца сервера: ${service.adminKey}\nЭтот ключ нужен только ГМу для создания комнат. Не отправляй его игрокам.`);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => service.close().then(() => process.exit(0)));
