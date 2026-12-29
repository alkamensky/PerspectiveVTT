import { bundled, bundledManifest } from './bundled.js';
import { catalogEntry, fetchManifest } from './manifest.js';

// The standalone web host has one browser profile per origin. Desktop
// campaigns instead use the shared GM store exposed by the preload bridge.
function browserStore(records) {
  const key = 'perspectivevtt.modules.v1';
  function read() {
    const saved = JSON.parse(localStorage.getItem(key) || '[]').map(catalogEntry);
    const entries = new Map(saved.map(entry => [entry.manifest.id, entry]));
    for (const record of records()) {
      if (entries.has(record.manifest.id)) continue;
      try { entries.set(record.manifest.id, catalogEntry(record)); } catch { /* Local or built in. */ }
    }
    if (entries.size !== saved.length) write(entries);
    return entries;
  }
  function write(entries) {
    const list = [...entries.values()];
    localStorage.setItem(key, JSON.stringify(list));
    return list;
  }
  return {
    list: () => [...read().values()],
    put(entry) { return write(read().set(entry.manifest.id, entry)); },
    remove(id) { const entries = read(); entries.delete(id); return write(entries); },
  };
}

export function createModuleCatalog(records) {
  const store = window.perspectiveDesktop?.modules || browserStore(records);
  const local = new Map([...bundled.keys()].map(id => [id, bundledManifest(id)]));
  let shared = new Map();
  function setShared(entries) {
    shared = new Map(entries.map(entry => [entry.manifest.id, entry]));
  }
  return {
    async load() {
      const [disk, saved] = await Promise.allSettled([
        (async () => {
          const response = await fetch('/api/modules', { cache: 'no-store', signal: AbortSignal.timeout(10000) });
          if (!response.ok) throw new Error();
          const paths = await response.json();
          return Promise.allSettled(paths.map(path => fetchManifest(new URL(path, location.origin).href)));
        })(),
        Promise.resolve().then(() => store.list()),
      ]);
      const warnings = [];
      if (saved.status === 'fulfilled') setShared(saved.value);
      else warnings.push('Не удалось прочитать общий каталог ведущего.');
      if (disk.status === 'fulfilled') {
        for (const id of local.keys()) if (!bundled.has(id)) local.delete(id);
        for (const item of disk.value) {
          if (item.status === 'fulfilled' && !local.has(item.value.id)) local.set(item.value.id, item.value);
          else warnings.push('Пропущен некорректный или повторяющийся манифест.');
        }
      } else warnings.push('Не удалось прочитать список модулей с диска.');
      return [...new Set(warnings)].join(' ');
    },
    entries() {
      const manifests = new Map(local);
      for (const [id, entry] of shared) manifests.set(id, entry.manifest);
      // Keep the approved source of an existing installation. A catalog
      // refresh alone must never replace a running module or expand its grants.
      for (const { manifest } of records()) {
        // A disabled built-in may still have the name saved by an older build.
        if (!bundled.has(manifest.id)) manifests.set(manifest.id, manifest);
      }
      return manifests;
    },
    grants(manifest) { return shared.get(manifest.id)?.grants ?? manifest.permissions; },
    async put(manifest, grants) {
      const entry = catalogEntry({ manifest, grants });
      const previous = records().find(r => r.manifest.id === manifest.id) || shared.get(manifest.id);
      if (previous && previous.manifest.manifestUrl !== manifest.manifestUrl) throw new Error('Этот ID уже занят модулем из другого источника.');
      setShared(await store.put(entry));
    },
    async remove(id) { setShared(await store.remove(id)); },
  };
}
