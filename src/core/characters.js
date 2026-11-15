export function characterCards(project, assets) {
  const profiles = project.characters || [], claimed = new Set(profiles.flatMap(p => [p.modelAssetId, p.tokenAssetId, ...(p.sourceAssetIds || [])]).filter(Boolean));
  const cards = [...profiles.map(p => ({ ...p, isCharacter: true, kind: 'figure' })), ...assets.filter(a => a.kind === 'figure' && !claimed.has(a.id)).map(a => ({
    id: a.id, name: (a.sourceName || a.name).replace(/\.(glb|fbx|png|jpe?g|webp)$/i,''), createdAt: a.createdAt, isCharacter: true, kind: 'figure',
    modelAssetId: a.mediaType === 'image' ? null : a.id, tokenAssetId: a.mediaType === 'image' ? a.id : null,
    modelSize: project.assetSizeDefaults?.[a.id] || a.modelSize, base: project.assetBaseDefaults?.[a.id] || a.base,
  }))];
  return cards.map(p => ({ ...p, previewAsset: p.tokenAssetId ? { id: p.tokenAssetId, kind: 'figure', mediaType: 'image' } : assets.find(a => a.id === p.modelAssetId) }));
}
export function characterAppearance(profile) {
  return { modelAssetId: profile.modelAssetId || null, tokenAssetId: profile.tokenAssetId || null, tokenFit: profile.tokenFit || 'contain' };
}
export function characterDescriptor(profile, is2d) {
  const assetId = is2d ? profile.tokenAssetId || profile.modelAssetId : profile.modelAssetId || profile.tokenAssetId;
  const kind = assetId === profile.modelAssetId ? 'glb' : 'token';
  return { kind, id: assetId, characterId: profile.id, appearance: characterAppearance(profile), name: profile.name, origin: 'characters', base: profile.base, modelSize: profile.modelSize };
}
export function characterVisual(record, is2d) {
  const appearance = record.appearance;
  if (!appearance) return record;
  const assetId = is2d ? appearance.tokenAssetId || appearance.modelAssetId : appearance.modelAssetId || appearance.tokenAssetId;
  return { ...record, kind: assetId === appearance.modelAssetId ? 'glb' : 'token', assetId };
}
export function syncCharacterInstances(project, profile) {
  const affected = [];
  for (const scene of project.scenes) for (const figure of scene.figures) {
    if (figure.characterId === profile.id || (!figure.characterId && [profile.id, profile.modelAssetId, profile.tokenAssetId].includes(figure.assetId) && figure.assetId)) {
      figure.characterId = profile.id; figure.appearance = characterAppearance(profile); affected.push(figure.id);
      if (figure.characterName && figure.name === figure.characterName) figure.name = profile.name;
      figure.characterName = profile.name;
      if (figure.modelSize === undefined && profile.modelSize) figure.modelSize = structuredClone(profile.modelSize);
      if (figure.base === undefined && profile.base) figure.base = structuredClone(profile.base);
    }
  }
  return affected;
}
