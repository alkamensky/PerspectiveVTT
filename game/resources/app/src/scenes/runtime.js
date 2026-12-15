import { getAsset } from '../storage.js';
import { safeJSON } from '../network/protocol.js';
import { readScenePackage } from './archive.js';

// This bootstrap runs in an opaque sandbox. Only our static code goes into
// srcdoc. All archive bytes, including JavaScript, cross a private channel.
function bootstrap() {
  addEventListener('message', event => {
    if (event.source !== parent || !event.ports[0]) return;
    const port = event.ports[0], { files, manifest } = event.data;
    let { context } = event.data;
    const urls = new Map(), changes = new Set(), messages = new Set();
    function asset(path) {
      if (!files.has(path)) throw new Error('В пакете нет файла ' + path);
      if (!urls.has(path)) urls.set(path, URL.createObjectURL(files.get(path)));
      return urls.get(path);
    }
    function listen(set, callback) { set.add(callback); return () => set.delete(callback); }
    function send(type, value, limit) {
      const json = JSON.stringify(value);
      if (json === undefined || new TextEncoder().encode(json).length > limit) throw new Error('Проверь формат и размер данных сцены.');
      port.postMessage({ type, data: JSON.parse(json) });
    }
    const fail = error => port.postMessage({ type: 'error', message: String(error?.message || error).slice(0, 250) });
    let checkpoint = null, lastSave = -Infinity;
    addEventListener('error', event => fail(event.error || event.message));
    addEventListener('unhandledrejection', event => fail(event.reason));
    port.onmessage = ({ data }) => {
      if (data.type === 'context') {
        context = data.context;
        for (const fn of changes) fn(context);
      } else if (data.type === 'event') {
        for (const fn of messages) fn({ from: data.from, data: data.data });
      }
    };
    window.PVTT = Object.freeze({
      version: 1, asset,
      get context() { return context; },
      onChange: fn => listen(changes, fn),
      onMessage: fn => listen(messages, fn),
      send: data => send('send', data, 4096),
      save(state) {
        if (context.me.role !== 'gm') throw new Error('Состояние сохраняет ведущий.');
        const delay = Math.max(0, lastSave + 205 - performance.now());
        clearTimeout(checkpoint);
        const value = structuredClone(state);
        const flush = () => { lastSave = performance.now(); send('save', value, 65536); };
        if (delay === 0) flush();
        else checkpoint = setTimeout(flush, delay);
      },
    });
    const script = document.createElement('script');
    script.src = asset(manifest.entry);
    script.onerror = () => fail('Не удалось запустить ' + manifest.entry);
    script.onload = () => port.postMessage({ type: 'ready' });
    document.body.append(script);
  }, { once: true });
}

function documentSource() {
  const nonce = [...crypto.getRandomValues(new Uint32Array(4))].join('');
  return '<!doctype html><html lang="ru"><head><meta charset="utf-8">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'nonce-' + nonce +
    '\' blob:; style-src \'unsafe-inline\' blob:; img-src blob: data:; font-src blob: data:; media-src blob: data:; ' +
    'connect-src blob: data:; frame-src \'none\'; worker-src \'none\'; base-uri \'none\'; form-action \'none\'">' +
    '<style>html,body,#app{width:100%;height:100%;overflow:hidden;margin:0}body{color:white;background:#101b2c;font:16px system-ui}</style>' +
    '</head><body><div id="app"></div><script nonce="' + nonce + '">(' + bootstrap.toString() + ')()</script></body></html>';
}

export function createPackageRuntime({ state, commands, connection, persist }) {
  const stage = document.getElementById('package-stage'), wait = document.getElementById('package-wait');
  const status = document.getElementById('package-status'), retry = document.getElementById('package-retry');
  const library = document.getElementById('package-library');
  let current = null;

  function context() {
    const room = connection(), scene = state.active;
    const members = room ? room.members.map(({ id, name, role }) => ({ id, name, role })) : [{ id: 'local', name: 'ГМ', role: 'gm' }];
    const me = members.find(m => m.id === room?.session.playerId) || (room
      ? { id: room.session.playerId, name: '', role: room.session.role } : members[0]);
    return { me, members, online: !!room?.connected, scene: { id: scene.id, title: scene.name, dimension: scene.config.dimension }, state: scene.gameState ?? {} };
  }
  function active(run) {
    return run && current === run && run.id === state.active?.id && run.packageId === state.active.config.packageId && state.active.config.perspective === 'package';
  }
  function dispose() {
    if (current) {
      clearTimeout(current.timer);
      current.port?.close();
      current.frame?.remove();
      current = null;
    }
    stage.hidden = library.hidden = true;
  }
  function fail(run, error) {
    if (!active(run)) return;
    clearTimeout(run.timer);
    run.port?.close(); run.port = null;
    run.frame?.remove(); run.frame = null;
    status.textContent = 'Не удалось открыть сцену. ' + error.message;
    wait.hidden = false; retry.hidden = false;
  }
  function receive({ sceneId, packageId, from, data }) {
    if (active(current) && current.id === sceneId && current.packageId === packageId) current.port?.postMessage({ type: 'event', from, data });
  }
  function message(run, packet) {
    if (!active(run) || !run.port) return;
    try {
      if (packet?.type === 'ready') {
        clearTimeout(run.timer);
        wait.hidden = true; run.frame.style.visibility = 'visible';
        if (!state.networkModal && document.getElementById('library-backdrop').hidden) run.frame.focus();
        return;
      }
      if (packet?.type === 'error') throw new Error(String(packet.message).slice(0, 250));
      const now = performance.now();
      if (now - run.since >= 1000) { run.since = now; run.count = 0; run.saves = 0; }
      if (packet?.type === 'send') {
        if (++run.count > 20) return;
        const data = safeJSON(packet.data, 4096), room = connection();
        if (room) room.sendSceneEvent(run.id, run.packageId, data);
        else receive({ sceneId: run.id, packageId: run.packageId, from: context().me, data });
      } else if (packet?.type === 'save' && state.role === 'gm') {
        if (++run.saves > 6) return;
        const gameState = safeJSON(packet.data, 65536);
        if (!gameState || typeof gameState !== 'object' || Array.isArray(gameState)) throw new Error('Состояние сцены должно быть объектом JSON.');
        if (JSON.stringify(gameState) === JSON.stringify(state.active.gameState)) return;
        commands.updateScene({ gameState });
        persist(); sync();
      }
    } catch (error) { fail(run, error); }
  }
  async function mount(run) {
    const record = await getAsset(run.packageId);
    if (!active(run)) return;
    if (record?.kind !== 'scene') throw new Error('Не найден архив в библиотеке.');
    const { manifest, files } = await readScenePackage(record.blob);
    if (!active(run)) return;
    if (manifest.dimension !== state.active.config.dimension) throw new Error('Вид сцены не совпадает с архивом.');
    const frame = run.frame = document.createElement('iframe');
    frame.title = state.active.name; frame.style.visibility = 'hidden';
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.setAttribute('allow', "camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'");
    frame.referrerPolicy = 'no-referrer';
    frame.onload = () => {
      if (!active(run) || frame !== run.frame) return;
      if (run.port) { fail(run, new Error('Переход из сцены на другую страницу запрещён.')); return; }
      const channel = new MessageChannel();
      run.port = channel.port1;
      run.port.onmessage = event => message(run, event.data);
      const initial = context();
      run.snapshot = JSON.stringify(initial);
      frame.contentWindow.postMessage({ manifest, files, context: initial }, '*', [channel.port2]);
    };
    frame.srcdoc = documentSource();
    run.timer = setTimeout(() => fail(run, new Error('Истекло время запуска.')), 20000);
    stage.append(frame);
  }
  function sync() {
    const scene = state.active;
    if (scene?.config.perspective !== 'package') { if (current) dispose(); return; }
    if (active(current)) {
      if (!current.port) return;
      const next = context(), snapshot = JSON.stringify(next);
      if (current.snapshot !== snapshot) {
        current.snapshot = snapshot;
        current.port.postMessage({ type: 'context', context: next });
      }
      return;
    }
    dispose();
    const run = current = { id: scene.id, packageId: scene.config.packageId, since: performance.now(), count: 0, saves: 0 };
    stage.hidden = false; library.hidden = state.role !== 'gm';
    wait.hidden = false; retry.hidden = true;
    status.textContent = 'Загрузка сцены «' + scene.name + '»…';
    mount(run).catch(error => fail(run, error));
  }
  retry.onclick = () => { dispose(); sync(); };
  return { receive, sync, dispose };
}
