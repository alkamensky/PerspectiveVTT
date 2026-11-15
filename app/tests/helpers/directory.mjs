// Transactional in-memory implementation of the File System Access handle contract.
export class Directory {
  constructor(name = 'Test library') { this.name = name; this.files = new Map(); this.directories = new Map(); }
  async getDirectoryHandle(name, options = {}) {
    if (!this.directories.has(name)) {
      if (!options.create) throw new DOMException('Missing directory', 'NotFoundError');
      this.directories.set(name, new Directory(name));
    }
    return this.directories.get(name);
  }
  async getFileHandle(name, options = {}) {
    if (!this.files.has(name)) {
      if (!options.create) throw new DOMException('Missing file', 'NotFoundError');
      this.files.set(name, new File([], name));
    }
    return {
      getFile: async () => this.files.get(name),
      createWritable: async () => {
        let staged;
        return {
          write: async contents => { staged = new File([contents], name); },
          close: async () => {
            if (this.failWrite === name) throw new Error('Disk write failed');
            this.files.set(name, staged);
          }, abort: async () => {},
        };
      },
    };
  }
}
