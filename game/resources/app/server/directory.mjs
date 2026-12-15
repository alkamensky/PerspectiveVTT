import { mkdir, lstat, open, rename, rm } from 'node:fs/promises';
import { openAsBlob } from 'node:fs';
import { resolve, join } from 'node:path';

function leaf(name) {
  if (typeof name !== 'string' || !name || /[\\/\x00:]/.test(name) || ['.', '..'].includes(name)) throw new Error('Invalid file name');
  return name;
}

async function inspect(path) {
  try {
    const info = await lstat(path);
    if (info.isSymbolicLink()) throw new Error('Symbolic links are not supported in the content directory');
    return info;
  } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

export class NodeDirectory {
  constructor(path) { this.path = resolve(path); }
  static async create(path) {
    await mkdir(path, { recursive: true });
    await inspect(path);
    return new NodeDirectory(path);
  }
  async getDirectoryHandle(name, options = {}) {
    const target = join(this.path, leaf(name));
    let info = await inspect(target);
    if (!info && options.create) { await mkdir(target); info = await inspect(target); }
    if (!info) throw new DOMException('Directory not found', 'NotFoundError');
    if (!info.isDirectory()) throw new Error('Content path is not a directory');
    return new NodeDirectory(target);
  }
  async getFileHandle(name, options = {}) {
    const target = join(this.path, leaf(name));
    const info = await inspect(target);
    if (!info && !options.create) throw new DOMException('File not found', 'NotFoundError');
    if (info && !info.isFile()) throw new Error('Content path is not a file');
    return {
      getFile: async () => {
        await inspect(target);
        try { return new File([await openAsBlob(target)], name); }
        catch (error) { if (error.code === 'ENOENT') throw new DOMException('File not found', 'NotFoundError'); throw error; }
      },
      createWritable: async () => {
        await inspect(target);
        const temporary = join(this.path, `.${name}.${crypto.randomUUID()}.tmp`);
        const output = await open(temporary, 'wx');
        let closed = false;
        return {
          write: async data => output.writeFile(data instanceof Blob ? Buffer.from(await data.arrayBuffer()) : data),
          close: async () => {
            await output.close(); closed = true;
            await inspect(target);
            await rename(temporary, target);
          },
          abort: async () => { if (!closed) await output.close(); await rm(temporary, { force: true }); },
        };
      },
    };
  }
}
