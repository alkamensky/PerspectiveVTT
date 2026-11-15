// Normalize FBX once on import; rendering and saved scenes continue to use GLB.
export function isModelFile(file) { return /\.(glb|fbx)$/i.test(file.name); }
export function isMapImage(file) { return /\.(png|jpe?g|webp)$/i.test(file.name); }

const preparedModels = new WeakMap();
export function prepareModel(file, companions = []) {
  const previous = preparedModels.get(file);
  if (previous && previous.companions.length === companions.length && previous.companions.every((item, index) => item === companions[index])) return previous.promise;
  const promise = convertModel(file, companions);
  const entry = { companions: [...companions], promise }; preparedModels.set(file, entry);
  promise.catch(() => { if (preparedModels.get(file) === entry) preparedModels.delete(file); });
  return promise;
}

async function convertModel(file, companions = []) {
  if (!/\.fbx$/i.test(file.name)) return { file, metadata: {} };
  const [{ FBXLoader }, { GLTFExporter }, { LoadingManager }, { TGALoader }] = await Promise.all([
    import('three/addons/loaders/FBXLoader.js'), import('three/addons/exporters/GLTFExporter.js'),
    import('three'), import('three/addons/loaders/TGALoader.js'),
  ]);
  const urls = [];
  const textures = new Map(companions.map(item => [item.name.toLowerCase(), item]));
  const manager = new LoadingManager();
  manager.addHandler(/\.tga$/i, new TGALoader(manager));
  let started = false;
  const errors = [];
  let finish;
  const loaded = new Promise(resolve => { finish = resolve; });
  manager.onStart = () => { started = true; };
  manager.onLoad = () => finish();
  manager.onError = url => errors.push(url);
  manager.setURLModifier(url => {
    if (/^(blob:|data:)/i.test(url)) return url;
    const name = decodeURIComponent(url).replaceAll('\\', '/').split('/').pop().toLowerCase();
    const texture = textures.get(name);
    if (!texture) throw new Error(`FBX ссылается на текстуру «${name}». Добавь её вместе с моделью.`);
    const local = URL.createObjectURL(texture);
    urls.push(local);
    return local;
  });
  let model;
  try {
    model = new FBXLoader(manager).parse(await file.arrayBuffer(), '');
    if (started) await loaded;
    if (errors.length) throw new Error('Не удалось прочитать текстуры FBX. Проверь сопутствующие файлы.');
    const bytes = await new GLTFExporter().parseAsync(model, {
      binary: true, animations: model.animations || [], onlyVisible: false,
    });
    return {
      file: new File([bytes], file.name.replace(/\.fbx$/i, '.glb'), { type: 'model/gltf-binary' }),
      metadata: { sourceName: file.name, sourceFormat: 'FBX' },
    };
  } finally {
    for (const url of urls) URL.revokeObjectURL(url);
    model?.traverse(node => {
      node.geometry?.dispose();
      for (const material of [].concat(node.material || [])) {
        for (const value of Object.values(material)) if (value?.isTexture) value.dispose();
        material.dispose();
      }
    });
  }
}
