// Only code shipped with the application can register a local module. Neither a
// project nor a downloaded manifest supplies an import path or executable code.
export const bundled = new Map([
  ['org.perspectivevtt.archive', {
    name: 'Архив', icon: 'folder', version: '1.0.0', audience: 'everyone',
    description: 'Личные снимки поля с пометками. Записи остаются на устройстве.',
    load: () => import('./archive/index.js'),
  }],
  ['org.perspectivevtt.transcription', {
    name: 'Реплика', icon: 'microphone', version: '1.0.0', audience: 'gm',
    description: 'Запись и расшифровка речи с микрофона, из звонка или файла. Работает на компьютере ведущего.',
    desktopOnly: true, load: () => import('./transcription.js'),
  }],
]);

export function bundledManifest(id) {
  const { name, icon, version, description, audience } = bundled.get(id);
  return {
    id, manifestVersion: 1, apiVersion: 1, name, icon, version, description,
    author: 'PerspectiveVTT', audience, permissions: [],
    entry: 'builtin:' + id, manifestUrl: 'builtin:' + id,
  };
}
