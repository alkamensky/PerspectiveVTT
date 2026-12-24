import { mkdir, readFile, writeFile, rename, stat, realpath, lstat } from 'node:fs/promises';
import { join, resolve, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { FolderLibrary } from '../src/storage/folder.js';
import { NodeDirectory } from '../server/directory.mjs';
import { openDefaultLibrary } from '../server/library.mjs';
import { makeScene, DEFAULT_CONFIG } from '../src/core/project.js';
import { catalogEntry } from '../src/extensions/manifest.js';

const validId = id => typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id);
const samePath = (a, b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
async function exists(path) {
  try { return (await stat(path)).isFile(); }
  catch (error) { if (['ENOENT', 'ENOTDIR'].includes(error.code)) return false; throw error; }
}
function fields(input) {
  if (!input || typeof input.name !== 'string' || !input.name.trim() || input.name.trim().length > 80) throw new Error('Укажи название кампании: от 1 до 80 символов.');
  if (input.systemLabel !== undefined && (typeof input.systemLabel !== 'string' || input.systemLabel.trim().length > 80)) throw new Error('Название игры должно быть не длиннее 80 символов.');
  return { name: input.name.trim(), systemLabel: (input.systemLabel || '').trim() };
}
async function projectAt(path) {
  const project = JSON.parse(await readFile(join(path, 'project.json'), 'utf8'));
  if (project?.version !== 1 || !Array.isArray(project.scenes) || !project.scenes.length) throw new Error('Не удалось прочитать сцены кампании.');
  return project;
}

export class CampaignStore {
  constructor(directory) {
    this.directory = resolve(directory);
    this.file = join(this.directory, 'catalog.json');
    this.records = [];
    this.queue = Promise.resolve();
  }
  async open({ legacyLibrary, legacyRooms } = {}) {
    await mkdir(this.directory, { recursive: true });
    if ((await lstat(this.directory)).isSymbolicLink()) throw new Error('Каталог кампаний не должен быть символической ссылкой.');
    try {
      const catalog = JSON.parse(await readFile(this.file, 'utf8'));
      if (catalog?.version !== 1 || !Array.isArray(catalog.campaigns)) throw new Error('Неизвестный формат списка кампаний.');
      const ids = new Set();
      for (const record of catalog.campaigns) {
        if (!validId(record.id) || ids.has(record.id) || !isAbsolute(record.libraryPath || '') || !isAbsolute(record.roomsPath || '')) throw new Error('Повреждён список кампаний.');
        fields(record); ids.add(record.id);
      }
      this.records = catalog.campaigns;
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (legacyLibrary && (await exists(join(legacyLibrary, 'project.json')) || await exists(join(legacyLibrary, 'HOLLOWTABLE', 'project.json')))) {
      await this.addExisting(legacyLibrary, { name: 'Моя кампания', roomsPath: legacyRooms });
    }
    return this;
  }
  mutate(work) {
    const result = this.queue.then(work);
    this.queue = result.catch(() => {});
    return result;
  }
  async save(records) {
    const temporary = join(this.directory, 'catalog-' + randomUUID() + '.tmp');
    await writeFile(temporary, JSON.stringify({ version: 1, campaigns: records }, null, 2), { flag: 'wx' });
    await rename(temporary, this.file);
    this.records = records;
  }
  // All campaign windows use separate browser partitions. Store only reviewed
  // web packages next to the GM's campaign index, outside every game project.
  modules(change) {
    return this.mutate(async () => {
      const file = join(this.directory, 'modules.json');
      let data = { version: 1, packages: [], migrated: [] };
      try {
        data = JSON.parse(await readFile(file, 'utf8'));
        if (data?.version !== 1 || !Array.isArray(data.packages) || !Array.isArray(data.migrated)) throw new Error('Повреждён каталог модулей.');
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
      const packages = new Map(data.packages.map(catalogEntry).map(item => [item.manifest.id, item]));
      const migrated = new Set(data.migrated);
      // Include earlier installations even when the first campaign opened
      // after upgrading is a new one. Retry unavailable libraries next time.
      for (const record of this.records) {
        if (migrated.has(record.id)) continue;
        let project;
        try { project = await projectAt(record.libraryPath); } catch { continue; }
        for (const item of Array.isArray(project.extensions) ? project.extensions : []) {
          let entry;
          try { entry = catalogEntry(item); } catch { continue; }
          if (!packages.has(entry.manifest.id)) packages.set(entry.manifest.id, entry);
        }
        migrated.add(record.id);
      }
      if (change?.put) {
        const entry = catalogEntry(change.put), previous = packages.get(entry.manifest.id);
        if (previous && previous.manifest.manifestUrl !== entry.manifest.manifestUrl) throw new Error('Этот ID уже занят модулем из другого источника.');
        packages.set(entry.manifest.id, entry);
      } else if (change?.remove) packages.delete(change.remove);
      const entries = [...packages.values()];
      if (change || migrated.size !== data.migrated.length) {
        const temporary = join(this.directory, 'modules-' + randomUUID() + '.tmp');
        await writeFile(temporary, JSON.stringify({ version: 1, packages: entries, migrated: [...migrated] }), { flag: 'wx' });
        await rename(temporary, file);
      }
      return entries;
    });
  }
  get(id) {
    const record = this.records.find(record => record.id === id);
    if (!record) throw new Error('Кампания не найдена.');
    return structuredClone(record);
  }
  async list() {
    await this.queue;
    return Promise.all(this.records.map(async record => {
      const { id, name, systemLabel, rulesetId, createdAt, updatedAt, lastOpenedAt } = record;
      const summary = { id, name, systemLabel, rulesetId: rulesetId || null, createdAt, updatedAt, lastOpenedAt };
      try { return { ...summary, sceneCount: (await projectAt(record.libraryPath)).scenes.length, available: true }; }
      catch { return { ...summary, sceneCount: 0, available: false, error: 'Папка кампании недоступна или файл сцен повреждён.' }; }
    }));
  }
  create(input) {
    const metadata = fields(input);
    return this.mutate(async () => {
      const id = randomUUID(), base = join(this.directory, id), now = Date.now();
      const record = { id, ...metadata, rulesetId: null, createdAt: now, updatedAt: now, lastOpenedAt: null,
        libraryPath: join(base, 'assets'), roomsPath: join(base, 'rooms'), source: 'managed' };
      const folder = await new FolderLibrary(await NodeDirectory.create(record.libraryPath)).open();
      const scene = makeScene('Первая сцена', { ...DEFAULT_CONFIG, perspective: '2d' });
      await folder.saveProject({ version: 1, activeId: scene.id, scenes: [scene] });
      await this.save([...this.records, record]);
      return { id, ...metadata };
    });
  }
  addExisting(path, { name = 'Добавленная кампания', roomsPath } = {}) {
    return this.mutate(async () => {
      const base = resolve(path);
      if (!await exists(join(base, 'project.json')) && !await exists(join(base, 'HOLLOWTABLE', 'project.json'))) throw new Error('В выбранной папке нет кампании PerspectiveVTT (project.json).');
      const actualPath = await realpath(await exists(join(base, 'project.json')) ? base : join(base, 'HOLLOWTABLE'));
      const previous = this.records.find(record => samePath(record.libraryPath, actualPath));
      if (previous) return { id: previous.id, name: previous.name };
      await openDefaultLibrary(actualPath);
      await projectAt(actualPath);
      const id = randomUUID(), now = Date.now();
      const record = { id, ...fields({ name }), rulesetId: null, createdAt: now, updatedAt: now, lastOpenedAt: null,
        libraryPath: actualPath, roomsPath: roomsPath ? resolve(roomsPath) : join(this.directory, id, 'rooms'), source: 'linked' };
      await this.save([...this.records, record]);
      return { id, name: record.name };
    });
  }
  update(id, input) {
    const metadata = fields(input);
    return this.mutate(async () => {
      this.get(id);
      await this.save(this.records.map(record => record.id === id ? { ...record, ...metadata, updatedAt: Date.now() } : record));
      return { id, ...metadata };
    });
  }
  markOpened(id) {
    return this.mutate(async () => {
      this.get(id);
      await this.save(this.records.map(record => record.id === id ? { ...record, lastOpenedAt: Date.now() } : record));
    });
  }
}
