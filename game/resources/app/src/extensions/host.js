import { canLoad, requirePermission, jsonData } from './policy.js';
import { localModulePath, validateManifest } from './manifest.js';
import { createExtensionAPI } from './api.js';

const EVENTS = { 'scene.change': 'scene.read', 'figures.change': 'scene.read', 'selection.change': 'selection', 'storage.change': 'storage', 'camera.change': 'camera' };
export function createExtensionHost(options) {
  const { state, session, persist } = options;
  const running = new Map();
  let serial = Promise.resolve(), timer = null, disposed = false;
  const pendingEvents = new Set();
  const api = createExtensionAPI({ ...options, ui: {
    actions: (record, items) => {
      if (!Array.isArray(items) || items.length > 12) throw new Error('Не более 12 действий на расширение.');
      const ids = new Set();
      const actions = items.map(item => {
        if (!item || typeof item.id !== 'string' || !/^[a-z0-9.-]{1,60}$/i.test(item.id) || ids.has(item.id) || typeof item.title !== 'string' || !item.title || item.title.length > 60 || !['toolbar', 'selection'].includes(item.target)) throw new Error('Некорректное действие.');
        ids.add(item.id); return { id: item.id, title: item.title, target: item.target };
      });
      options.onActions(record, actions); return true;
    },
    resize: (record, width, height) => { options.onResize(record, width, height); return true; },
    emit,
  } });
  function emit(name) {
    if (disposed) return;
    pendingEvents.add(name);
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      for (const name of pendingEvents) for (const runtime of running.values()) {
        try { requirePermission(runtime.record, session, EVENTS[name]); }
        catch { continue; }
        if (runtime.events.has(name)) runtime.port?.postMessage({ type: 'event', name });
      }
      pendingEvents.clear();
    }, 50);
  }
  function validRecord(record) {
    if (!record?.enabled || !canLoad(record.manifest, session)) throw new Error('Расширение недоступно.');
    return true;
  }
  function stop(id) {
    const runtime = running.get(id); if (!runtime) return;
    runtime.port?.close(); runtime.frame.remove(); running.delete(id);
    options.onStop?.(id);
    options.onActions(runtime.record, []);
  }
  function mount(record, container) {
    validRecord(record); stop(record.manifest.id);
    const frame = document.createElement('iframe');
    frame.title = record.manifest.name;
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.setAttribute('referrerpolicy', 'no-referrer');
    frame.setAttribute('allow', "camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'");
    const runtime = { record, frame, port: null, events: new Set(), pending: 0, count: 0, windowStart: Date.now() };
    running.set(record.manifest.id, runtime);
    // Invalidate the old MessagePort on navigation/reload. The new SDK reconnects.
    frame.addEventListener('load', () => { runtime.port?.close(); runtime.port = null; runtime.events.clear(); options.onActions(record, []); options.onStop?.(record.manifest.id); });
    // A LAN player must load the installed package through their own room
    // origin, even when the host connected to it through a loopback address.
    frame.src = localModulePath(record.manifest.entry) || record.manifest.entry;
    container.append(frame); return frame;
  }
  function receive(event) {
    if (event.data?.type !== 'hollowtable:connect' || event.data?.apiVersion !== 1 || event.origin !== 'null') return;
    const runtime = [...running.values()].find(r => r.frame.contentWindow === event.source);
    if (!runtime || runtime.port) return;
    try { validRecord(runtime.record); } catch { return; }
    const channel = new MessageChannel();
    runtime.port = channel.port1;
    channel.port1.onmessage = message => request(runtime, channel.port1, message.data);
    channel.port1.start();
    event.source.postMessage({ type: 'hollowtable:connected', apiVersion: 1 }, '*', [channel.port2]);
  }
  function request(runtime, port, data) {
    const reply = (result, error) => { try { port.postMessage({ type: 'response', id: data.id, result, error }); } catch {} };
    if (!data || data.type !== 'request' || typeof data.id !== 'string' || data.id.length > 80 || typeof data.method !== 'string') return;
    if (Date.now() - runtime.windowStart > 1000) { runtime.windowStart = Date.now(); runtime.count = 0; }
    if (++runtime.count > 100 || runtime.pending >= 20) { reply(null, 'Слишком много запросов.'); return; }
    runtime.pending++;
    serial = serial.then(async () => {
      try {
        if (disposed || running.get(runtime.record.manifest.id) !== runtime || runtime.port !== port) throw new Error('Сессия расширения завершена.');
        validRecord(runtime.record);
        const args = jsonData(data.args ?? {}, 262144);
        let result;
        if (data.method === 'events.subscribe') {
          const permission = EVENTS[args.name]; if (!permission) throw new Error('Неизвестное событие.');
          requirePermission(runtime.record, session, permission); runtime.events.add(args.name); result = true;
        } else if (data.method === 'events.unsubscribe') { runtime.events.delete(args.name); result = true; }
        else result = await api.call(runtime.record, data.method, args);
        reply(result);
      } catch (error) { reply(null, error.message || 'Ошибка расширения.'); }
      finally { runtime.pending--; }
    });
  }
  window.addEventListener('message', receive);
  return {
    session, emit, mount, stop, running,
    records: () => {
      const seen = new Set();
      return (Array.isArray(state.project.extensions) ? state.project.extensions : []).filter(record => {
        try {
          if (!record || typeof record.enabled !== 'boolean' || !Array.isArray(record.grants)) return false;
          const manifest = validateManifest(record.manifest, record.manifest?.manifestUrl);
          if (seen.has(manifest.id) || record.grants.some(p => !manifest.permissions.includes(p))) return false;
          seen.add(manifest.id); return seen.size <= 32;
        } catch { return false; }
      });
    },
    install(manifest, grants, enabled = false) {
      if (session.role !== 'gm') throw new Error('Устанавливать расширения может только ГМ.');
      const normalized = validateManifest(manifest, manifest.manifestUrl);
      if (!Array.isArray(grants) || grants.some(p => !normalized.permissions.includes(p))) throw new Error('Некорректные разрешения.');
      const records = this.records(); const previous = records.find(r => r.manifest.id === normalized.id);
      if (!previous && records.length >= 32) throw new Error('Не более 32 расширений на проект.');
      if (previous && previous.manifest.manifestUrl !== normalized.manifestUrl) throw new Error('Этот ID уже установлен с другого адреса. Сначала удали прежнее расширение.');
      stop(normalized.id);
      const record = { manifest: normalized, grants: [...new Set(grants)], enabled: previous?.enabled ?? enabled };
      state.project.extensions = [...records.filter(r => r.manifest.id !== normalized.id), record];
      persist(); return record;
    },
    enable(id, enabled) {
      if (session.role !== 'gm') throw new Error('Настройки расширений меняет только ГМ.');
      const record = this.records().find(r => r.manifest.id === id); if (!record) throw new Error('Расширение не найдено.');
      record.enabled = !!enabled; stop(id); persist();
    },
    remove(id) {
      if (session.role !== 'gm') throw new Error('Удалять расширения может только ГМ.');
      stop(id); state.project.extensions = this.records().filter(r => r.manifest.id !== id); persist();
    },
    action(id, actionId) { const runtime = running.get(id); if (runtime) { validRecord(runtime.record); runtime.port?.postMessage({ type: 'event', name: 'ui.action', data: { id: actionId } }); } },
    dispose() { disposed = true; clearTimeout(timer); window.removeEventListener('message', receive); for (const id of [...running.keys()]) stop(id); },
  };
}
