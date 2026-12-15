// Single-user mock for Vite. Only main.js and its imports are shipped.
const folder = new URLSearchParams(location.search).get('scene') || '2d';
const scenes = import.meta.glob('./*/main.js');
const run = scenes['./' + folder + '/main.js'];
if (!run) throw new Error('Папка сцены не найдена.');
const { dimension, title } = await (await fetch('./' + folder + '/scene.json')).json();
const changes = new Set(), messages = new Set();
const me = { id: 'preview', name: 'ГМ', role: 'gm' };
let context = { me, members: [me], scene: { id: folder, title, dimension }, state: {}, online: false };
window.PVTT = {
  version: 1,
  asset: path => './' + folder + '/' + path,
  get context() { return context; },
  onChange(fn) { changes.add(fn); return () => changes.delete(fn); },
  onMessage(fn) { messages.add(fn); return () => messages.delete(fn); },
  send(data) { for (const fn of messages) fn({ from: me, data }); },
  save(state) { context = { ...context, state }; for (const fn of changes) fn(context); }
};
await run();
