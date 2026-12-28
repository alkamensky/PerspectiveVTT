const DIRECTORIES = { image: 'Карты', map: 'Карты', figure: 'Персонажи', prop: 'Объекты', texture: 'Текстуры', scene: 'Сцены' };

export async function contentHash(blob) {
  const bytes = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(bytes)].map(value => value.toString(16).padStart(2, '0')).join('');
}

async function readJSON(directory, name) {
  try { return JSON.parse(await (await (await directory.getFileHandle(name)).getFile()).text()); }
  catch (error) { if (error.name === 'NotFoundError') return null; throw error; }
}

async function writeFile(directory, name, contents) {
  const file = await directory.getFileHandle(name, { create: true });
  const stream = await file.createWritable();
  try { await stream.write(contents); await stream.close(); }
  catch (error) { await stream.abort().catch(() => {}); throw error; }
}

export class FolderLibrary {
  constructor(directory) {
    this.directory = directory;
    this.manifest = { version: 1, assets: [] };
    this.queue = Promise.resolve();
  }

  async open() {
    const saved = await readJSON(this.directory, 'library.json');
    if (saved) {
      if (saved.version !== 1 || !Array.isArray(saved.assets)) throw new Error('Неизвестный формат library.json. Файл не изменён.');
      for (const asset of saved.assets) this.validatePath(asset.path);
      this.manifest = saved;
    }
    this.hasManifest = !!saved;
    return this;
  }

  validatePath(path) {
    if (!Array.isArray(path) || path.length !== 2 || !Object.values(DIRECTORIES).includes(path[0]) || !path[1] || /[\\/\x00]/.test(path[1]) || ['.', '..'].includes(path[1])) {
      throw new Error('Некорректный путь материала в library.json.');
    }
  }

  enqueue(work) {
    const result = this.queue.then(work);
    this.queue = result.catch(() => {});
    return result;
  }

  async getAsset(id) {
    await this.queue;
    const record = this.manifest.assets.find(item => item.id === id);
    if (!record) return null;
    this.validatePath(record.path);
    const directory = await this.directory.getDirectoryHandle(record.path[0]);
    const blob = await (await directory.getFileHandle(record.path[1])).getFile();
    return { ...record, blob };
  }

  async listAssets(kind) {
    await this.queue;
    return this.manifest.assets.filter(asset => !kind || asset.kind === kind).map(asset => ({ ...asset }));
  }

  putAsset(record, preserveId = false) {
    return this.enqueue(async () => {
      if (!DIRECTORIES[record.kind]) throw new Error('Неизвестная категория материала.');
      const hash = await contentHash(record.blob);
      const duplicate = this.manifest.assets.find(asset => asset.hash === hash && asset.kind === record.kind);
      const sharedFile = this.manifest.assets.find(asset => asset.hash === hash);
      let path = sharedFile?.path;
      if (path) {
        this.validatePath(path);
        const directory = await this.directory.getDirectoryHandle(path[0], { create: true });
        try {
          const stored = await (await directory.getFileHandle(path[1])).getFile();
          if (await contentHash(stored) !== hash) throw new Error(`Файл «${path[1]}» изменён вне игры. Импортируй его под новым именем.`);
        } catch (error) {
          if (error.name !== 'NotFoundError') throw error;
          await writeFile(directory, path[1], record.blob);
        }
      }
      if (duplicate && !preserveId) return { ...duplicate };
      if (!path) {
        const directory = await this.directory.getDirectoryHandle(DIRECTORIES[record.kind], { create: true });
        const safe = record.name.normalize('NFKC').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/g, '').slice(0, 120) || 'model.glb';
        const dot = safe.lastIndexOf('.');
        const filename = dot > 0 ? `${safe.slice(0, dot)}--${hash.slice(0, 12)}${safe.slice(dot)}` : `${safe}--${hash.slice(0, 12)}`;
        // Do not overwrite an unrelated file, including one placed here manually.
        try {
          const existing = await (await directory.getFileHandle(filename)).getFile();
          if (await contentHash(existing) !== hash) throw new Error(`Файл «${filename}» уже существует с другим содержимым.`);
        } catch (error) { if (error.name !== 'NotFoundError') throw error; }
        await writeFile(directory, filename, record.blob);
        path = [DIRECTORIES[record.kind], filename];
      }
      const { blob, ...metadata } = record;
      const asset = { ...metadata, hash, path };
      const next = { version: 1, assets: [...this.manifest.assets.filter(item => item.id !== record.id), asset] };
      await writeFile(this.directory, 'library.json', JSON.stringify(next, null, 2));
      this.manifest = next;
      this.hasManifest = true;
      return { ...asset };
    });
  }

  async loadProject() {
    await this.queue;
    const project = await readJSON(this.directory, 'project.json');
    if (project && (project.version !== 1 || !Array.isArray(project.scenes) || !project.scenes.length)) throw new Error('Повреждён или неизвестен формат project.json.');
    return project;
  }

  saveProject(project) {
    const contents = JSON.stringify(project, null, 2);
    return this.enqueue(async () => {
      for (const name of new Set(Object.values(DIRECTORIES))) await this.directory.getDirectoryHandle(name, { create: true });
      if (!this.hasManifest) {
        await writeFile(this.directory, 'library.json', JSON.stringify(this.manifest, null, 2));
        this.hasManifest = true;
      }
      await writeFile(this.directory, 'project.json', contents);
    });
  }

  async verify() {
    for (const asset of await this.listAssets()) {
      const saved = await this.getAsset(asset.id);
      if (await contentHash(saved.blob) !== asset.hash) throw new Error(`Не удалось проверить запись «${asset.name}».`);
    }
  }
}
