import { FolderLibrary } from './storage/folder.js';
import { connection } from './storage/connection.js';
import { ServerLibrary } from './storage/server.js';

const DATABASE = 'three-d-owlbear-assets-v1';
const STORE = 'files';
const PROJECT_KEY = 'three-d-owlbear-scenes-v1';
let folder = null;
let folderLabel = '';
let storageMode = 'browser';
const STORAGE_MODE_KEY = 'hollowtable-storage-mode';
export function useRoomStorage(storage) { folder = storage; folderLabel = 'Материалы текущей комнаты · временная память'; storageMode = 'room'; }

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) {
        request.result.createObjectStore(STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transact(mode, callback) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = callback(tx.objectStore(STORE));
    req.onsuccess = () => { if (mode === 'readonly') resolve(req.result); };
    req.onerror = () => reject(req.error);
    tx.onerror = () => reject(tx.error);
    tx.oncomplete = () => { db.close(); if (mode !== 'readonly') resolve(req.result); };
    tx.onabort = () => { db.close(); reject(tx.error || new Error('Запись отменена.')); };
  });
}

export async function putAsset(file, kind = 'figure', metadata = {}) {
  const id = crypto.randomUUID();
  const record = { ...metadata, id, kind, name: file.name, blob: file, createdAt: Date.now() };
  if (folder) return folder.putAsset(record);
  await transact('readwrite', store => store.put(record));
  return { ...metadata, id, kind, name: file.name, createdAt: record.createdAt };
}

export async function getAsset(id, options) {
  if (!id) return null;
  if (folder) return folder.getAsset(id, options);
  return (await transact('readonly', store => store.get(id))) || null;
}

export async function listAssets(kind) {
  if (folder) return folder.listAssets(kind);
  const all = (await transact('readonly', store => store.getAll())) || [];
  return all.filter(asset => !kind || asset.kind === kind)
    .map(({ blob, ...metadata }) => metadata);
}

export async function loadProject() {
  if (folder) return folder.loadProject();
  try {
    const value = JSON.parse(localStorage.getItem(PROJECT_KEY) || 'null');
    return value?.version === 1 && Array.isArray(value.scenes) ? value : null;
  } catch { return null; }
}

export async function saveProject(project) {
  if (folder) {
    await folder.saveProject(project);
  } else localStorage.setItem(PROJECT_KEY, JSON.stringify(project));
}
export function storageInfo() { return { connected: !!folder, label: folderLabel, mode: storageMode }; }

export async function restoreFolder(requestAccess) {
  let preferred;
  try { preferred = localStorage.getItem(STORAGE_MODE_KEY); } catch {}
  if (preferred !== 'custom-folder' || !window.showDirectoryPicker) {
    const standard = await new ServerLibrary().open();
    // One-time migration of the former browser-only library, never the primary storage.
    if (standard.fresh) {
      const legacy = await loadProject();
      if (legacy) {
        const assets = await transact('readonly', store => store.getAll());
        const ids = new Set(assets.map(asset => asset.id));
        const references = legacy.scenes.flatMap(scene => [scene.config?.imageId, scene.config?.mapId, ...(scene.figures || []).flatMap(figure => [figure.assetId, figure.base?.textureId])]).filter(Boolean);
        references.push(...Object.values(legacy.assetBaseDefaults || {}).map(base => base.textureId).filter(Boolean));
        if (references.every(id => ids.has(id))) {
          for (const asset of assets) await standard.putAsset(asset, true);
          await standard.verify();
          await standard.saveProject(legacy);
          await transact('readwrite', store => store.clear());
          try { localStorage.removeItem(PROJECT_KEY); } catch {}
        }
      }
    }
    folder = standard; folderLabel = standard.path; storageMode = 'server';
    return;
  }
  const saved = await connection('get');
  if (!saved?.handle) { useDefaultFolder(); return restoreFolder(requestAccess); }
  if (await saved.handle.queryPermission({ mode: 'readwrite' }) !== 'granted') {
    if (!await requestAccess(saved.handle, saved.label)) throw new Error('Нет доступа к папке библиотеки.');
  }
  folder = await new FolderLibrary(saved.handle).open();
  folderLabel = saved.label;
  storageMode = 'custom-folder';
  if (!await folder.loadProject()) throw new Error('В сохранённой папке не найден project.json. Выбери папку с библиотекой.');
}

export async function connectFolder(project, root) {
  const directory = root.name === 'HOLLOWTABLE' ? root : await root.getDirectoryHandle('HOLLOWTABLE', { create: true });
  const next = await new FolderLibrary(directory).open();
  let targetProject = await next.loadProject();
  const migrating = !targetProject;
  if (migrating) {
    if (!project) throw new Error('В этой папке нет готовой библиотеки. Выбери папку с project.json.');
    const assets = folder ? await folder.listAssets() : await transact('readonly', store => store.getAll());
    for (const metadata of assets) {
      const record = folder ? await folder.getAsset(metadata.id) : metadata;
      await next.putAsset(record, true);
    }
    await next.verify();
    await next.saveProject(project);
    targetProject = await next.loadProject();
  }
  const label = root.name === 'HOLLOWTABLE' ? root.name : `${root.name}/HOLLOWTABLE`;
  await connection('put', { handle: directory, label });
  const wasBrowser = !folder;
  folder = next; folderLabel = label;
  storageMode = 'custom-folder';
  localStorage.setItem(STORAGE_MODE_KEY, 'custom-folder');
  let browserCleaned = true;
  if (migrating && wasBrowser) {
    try { await transact('readwrite', store => store.clear()); }
    catch { browserCleaned = false; }
  }
  return { project: targetProject, migrated: migrating, browserCleaned };
}

export function useDefaultFolder() { localStorage.setItem(STORAGE_MODE_KEY, 'server'); }
