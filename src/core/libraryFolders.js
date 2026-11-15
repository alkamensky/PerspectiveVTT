const CATEGORIES = new Set(['scenes', 'maps', 'characters', 'props']);

export function foldersFor(project, category) {
  return (project.libraryFolders || []).filter(folder => folder.category === category);
}

export function createFolder(project, category, name) {
  if (!CATEGORIES.has(category)) throw new Error('Неизвестная категория.');
  name = String(name || '').trim().slice(0, 80);
  if (!name) throw new Error('Укажи название папки.');
  const folder = { id: crypto.randomUUID(), category, name };
  project.libraryFolders = [...(project.libraryFolders || []), folder];
  return folder;
}

export function folderOf(project, category, id) {
  const folderId = project.libraryMembership?.[category]?.[id];
  return foldersFor(project, category).some(folder => folder.id === folderId) ? folderId : null;
}

export function moveToFolder(project, category, id, folderId) {
  if (!CATEGORIES.has(category)) throw new Error('Неизвестная категория.');
  if (folderId && !foldersFor(project, category).some(folder => folder.id === folderId)) throw new Error('Папка должна быть в той же категории.');
  project.libraryMembership ||= {};
  const members = project.libraryMembership[category] ||= {};
  if (folderId) members[id] = folderId; else delete members[id];
}

export function removeFolder(project, category, id) {
  project.libraryFolders = (project.libraryFolders || []).filter(folder => folder.id !== id || folder.category !== category);
  const members = project.libraryMembership?.[category] || {};
  for (const key of Object.keys(members)) if (members[key] === id) delete members[key];
}
