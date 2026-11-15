import { getAsset } from '../storage.js';
import { gridMetrics } from '../grids.js';

export async function mapSizeForAsset(assetId, config) {
  const asset = await getAsset(assetId);
  if (!asset) throw new Error('Изображение карты не найдено.');
  const bitmap = await createImageBitmap(asset.blob);
  const ratio = bitmap.height / bitmap.width; bitmap.close();
  const width = gridMetrics(config).width;
  return { width, height: Math.max(.1, Math.min(10000, width * ratio)) };
}
