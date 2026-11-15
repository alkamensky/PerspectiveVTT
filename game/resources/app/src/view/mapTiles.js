import { babylon as B } from './engine.js';
import { getAsset } from '../storage.js';
import { tileDimensions } from '../core/mapTiles.js';
import { makeFlatGrid } from './flatGrid.js';

export async function buildMapTile(entry, host, isCurrent) {
  entry.isMapTile = true;
  const face = B.MeshBuilder.CreateGround(`map-tile:${entry.record.id}`, { width: 1, height: 1 }, host.scene);
  face.parent = entry.visual; face.metadata = { figureId: entry.record.id, mapTile: true, surface: true };
  const material = new B.StandardMaterial(`map-tile:${entry.record.id}`, host.scene);
  material.disableLighting = true; material.emissiveColor = B.Color3.White(); material.specularColor = B.Color3.Black();
  material.backFaceCulling = false; face.material = material; entry.tokenMaterial = material;
  if (host.is2d) entry.tileGrid = makeFlatGrid(host, 1, 1, entry.visual);
  entry.tileBorder = B.MeshBuilder.CreateLines('map-outline', { points: [[-.5,-.5],[.5,-.5],[.5,.5],[-.5,.5],[-.5,-.5]].map(([x,z]) => new B.Vector3(x, .035, z)) }, host.scene);
  entry.tileBorder.parent = entry.visual; entry.tileBorder.color = B.Color3.FromHexString('#f6c56b'); entry.tileBorder.isPickable = false;
  const asset = await getAsset(entry.record.assetId);
  if (!isCurrent()) return;
  if (!asset) throw new Error('Изображение карты не найдено.');
  entry.tokenURL = URL.createObjectURL(asset.blob);
  const texture = new B.Texture(entry.tokenURL, host.scene, false, true, B.Texture.TRILINEAR_SAMPLINGMODE);
  texture.wrapU = texture.wrapV = B.Texture.CLAMP_ADDRESSMODE;
  material.diffuseTexture = material.emissiveTexture = texture;
}
export function updateMapTile(entry, record, host) {
  entry.record = structuredClone(record);
  const { width, height } = tileDimensions(record);
  entry.bodySize = { width, depth: height, height: .02 };
  entry.root.position.set(record.position.x, .003, record.position.z);
  entry.root.rotation.y = (record.rotation || 0) * Math.PI / 180;
  entry.visual.scaling.set(width, 1, height);
  entry.root.setEnabled(host.is2d && record.visible !== false);
  if (entry.tileGrid) {
    entry.tileGrid.material = host.board.gridMaterial;
    entry.tileGrid.isVisible = host.config.showGrid !== false;
  }
  if (entry.ring) entry.ring.isVisible = false;
  if (entry.tileBorder) entry.tileBorder.isVisible = host.selectedId === record.id;
}
