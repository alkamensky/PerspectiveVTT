// Only code shipped with the application can register a local module. Neither a
// project nor a downloaded manifest supplies an import path or executable code.
export const bundled = new Map([
  ['org.perspectivevtt.archive', {
    name: 'Архив', icon: 'folder', version: '1.0.0',
    description: 'Снимки игрового поля с пометками. У каждого свой архив в этом браузере. Снимки не передаются в комнату.',
    load: () => import('./archive/index.js'),
  }],
]);

export function bundledManifest(id) {
  const { name, icon, version, description } = bundled.get(id);
  return {
    id, manifestVersion: 1, apiVersion: 1, name, icon, version, description,
    author: 'PerspectiveVTT', audience: 'everyone', permissions: [],
    entry: 'builtin:' + id, manifestUrl: 'builtin:' + id,
  };
}
