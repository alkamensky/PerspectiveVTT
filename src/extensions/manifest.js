import { bundled, bundledManifest } from './bundled.js';

export const API_VERSION = 1;
// Local module URLs can carry the GM's loopback address and a temporary
// room port. Resolve these packages on the server that served this client.
export function localModulePath(value) {
  const url = new URL(value);
  if (!url.pathname.startsWith('/examples/extensions/')) return null;
  if (url.origin !== globalThis.location?.origin && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return null;
  return url.pathname + url.search + url.hash;
}
const ICONS = ['puzzle', 'initiative', 'dice', 'heart', 'music', 'book', 'measure'];
export const PERMISSIONS = Object.freeze({
  'scene.read': 'Читать сцену и видимые миниатюры',
  'scene.write': 'Создавать, менять и удалять доступные миниатюры',
  'scene.manage': 'Настраивать и переключать сцены (ГМ)',
  'selection': 'Читать и менять выделение',
  'storage': 'Хранить собственные данные расширения',
  'library.read': 'Читать список материалов библиотеки (ГМ)',
  'ui': 'Добавлять кнопки и уведомления',
  'camera': 'Управлять локальной камерой',
  'overlays': 'Рисовать временные 3D-маркеры и зоны',
});
export function webURL(value, base) {
  const url = new URL(value, base);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || (typeof window !== 'undefined' && url.origin === window.location?.origin);
  if (url.username || url.password || !(url.protocol === 'https:' || (url.protocol === 'http:' && local))) throw new Error('Нужен HTTPS URL (для разработки разрешён localhost).');
  return url.href;
}
export function validateManifest(value, source) {
  if (!value || value.manifestVersion !== 1 || value.apiVersion !== API_VERSION) throw new Error('Неподдерживаемая версия манифеста или API.');
  if (typeof value.id !== 'string' || !/^[a-z0-9][a-z0-9.-]{2,79}$/.test(value.id) || ['constructor', 'prototype', '__proto__'].includes(value.id)) throw new Error('Некорректный ID расширения.');
  if (bundled.has(value.id)) {
    const local = bundledManifest(value.id);
    if (source !== local.manifestUrl || value.entry !== local.entry) throw new Error('Этот ID зарезервирован для встроенного модуля.');
    return local;
  }
  const text = (key, limit, required = false) => {
    const v = value[key];
    if ((required && !v) || (v !== undefined && (typeof v !== 'string' || v.length > limit))) throw new Error(`Некорректное поле ${key}.`);
    return v || '';
  };
  const permissions = value.permissions || [];
  if (!Array.isArray(permissions) || permissions.some(p => !Object.hasOwn(PERMISSIONS, p))) throw new Error('Неизвестное разрешение расширения.');
  if (!['everyone', 'gm'].includes(value.audience)) throw new Error('audience должен быть everyone или gm.');
  const manifestUrl = webURL(source);
  const entry = webURL(text('entry', 2048, true), manifestUrl);
  if (new URL(entry).origin !== new URL(manifestUrl).origin) throw new Error('Страница расширения должна быть на том же сайте, что и манифест.');
  return { id: value.id, manifestVersion: 1, apiVersion: 1, name: text('name', 80, true), version: text('version', 40, true),
    icon: ICONS.includes(value.icon) ? value.icon : value.id === 'org.hollowtable.initiative' ? 'initiative' : 'puzzle',
    description: text('description', 500), author: text('author', 120), audience: value.audience,
    permissions: [...new Set(permissions)], entry, manifestUrl };
}
// A catalog entry is a package and its approved permissions. Keep campaign
// switches, SDK storage and personal notes out of the GM catalog.
export function catalogEntry(record) {
  const manifest = validateManifest(record?.manifest, record?.manifest?.manifestUrl);
  if (bundled.has(manifest.id) || localModulePath(manifest.manifestUrl)) throw new Error('Локальные модули уже доступны в каталоге.');
  if (!Array.isArray(record.grants) || record.grants.some(p => !manifest.permissions.includes(p))) throw new Error('Некорректные разрешения модуля.');
  return { manifest, grants: [...new Set(record.grants)] };
}
export async function fetchManifest(source) {
  const url = webURL(source);
  const response = await fetch(url, { mode: 'cors', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(`Манифест недоступен: HTTP ${response.status}.`);
  const reader = response.body.getReader();
  const chunks = []; let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > 65536) throw new Error('Манифест больше 64 КБ.');
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return validateManifest(JSON.parse(new TextDecoder().decode(bytes)), response.url || url);
}
