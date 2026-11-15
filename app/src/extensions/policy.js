// Session identity is supplied by the host, never by an extension or a manifest.
export function canLoad(manifest, session) { return manifest.audience === 'everyone' || session.role === 'gm'; }
export function canReadFigure(figure, session) { return session.role === 'gm' || figure.visible !== false; }
// Shared table: every player can manipulate every visible miniature.
// Optional owners metadata is descriptive, never a movement/access restriction.
export function canEditFigure(figure, session) { return canReadFigure(figure, session); }
export function requirePermission(record, session, permission, gm = false) {
  if (!record.enabled || !canLoad(record.manifest, session)) throw new Error('Расширение отключено или недоступно для этой роли.');
  if (!record.grants.includes(permission) || !record.manifest.permissions.includes(permission)) throw new Error(`Нет разрешения: ${permission}.`);
  if (gm && session.role !== 'gm') throw new Error('Это действие доступно только ГМу.');
}
export function jsonData(value, limit = 65536) {
  const text = JSON.stringify(value);
  if (text === undefined || new TextEncoder().encode(text).byteLength > limit) throw new Error(`Данные должны быть JSON размером до ${limit / 1024} КБ.`);
  return JSON.parse(text, (key, v) => {
    if (['__proto__', 'prototype', 'constructor'].includes(key)) throw new Error('Недопустимый ключ данных.');
    return v;
  });
}
