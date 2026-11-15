const DATABASE = 'hollowtable-folder-connection';

export function connection(operation, value) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('settings');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('settings', operation === 'get' ? 'readonly' : 'readwrite');
      const store = tx.objectStore('settings');
      const query = operation === 'get' ? store.get('directory') : store.put(value, 'directory');
      let result;
      query.onsuccess = () => { result = query.result; };
      tx.oncomplete = () => { db.close(); resolve(result); };
      tx.onerror = tx.onabort = () => { db.close(); reject(tx.error || new Error('Не удалось запомнить папку.')); };
    };
  });
}
