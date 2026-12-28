import { getAsset } from '../storage.js';
import { babylon as B, color } from './engine.js';

// Flat representations retain the same figure IDs, state and commands as miniatures.
export async function buildToken(entry, host, isCurrent) {
  const record = entry.renderRecord || entry.record;
  entry.isToken = true; entry.bodySize = { width: 1, height: .02, depth: 1 };
  const material = new B.StandardMaterial(`token-material:${entry.record.id}`, host.scene);
  material.disableLighting = true; material.specularColor = B.Color3.Black();
  material.emissiveColor = B.Color3.White(); material.backFaceCulling = false;
  // Transparent pixels must not write the selection stencil.
  material.transparencyMode = B.Material.MATERIAL_ALPHATESTANDBLEND;
  material.alphaCutOff = .05;
  entry.tokenMaterial = material;
  const face = B.MeshBuilder.CreateGround(`token:${entry.record.id}`, { width: 1, height: 1 }, host.scene);
  face.parent = entry.visual; face.position.y = .055;
  face.renderingGroupId = host.is2d ? 1 : 0;
  face.material = material; face.metadata = { figureId: entry.record.id };
  if (record.kind === 'token' && record.assetId) {
    const asset = await getAsset(record.assetId);
    if (!isCurrent()) return;
    if (!asset) throw new Error('Изображение токена не найдено.');
    let blob = asset.blob;
    if (record.appearance && globalThis.createImageBitmap) {
      const bitmap = await createImageBitmap(blob), canvas = document.createElement('canvas');
      canvas.width = canvas.height = Math.min(2048, Math.max(bitmap.width, bitmap.height));
      const ctx = canvas.getContext('2d'), size = canvas.width;
      const scale = (record.appearance.tokenFit === 'cover' ? Math.max : Math.min)(size / bitmap.width, size / bitmap.height);
      ctx.drawImage(bitmap, (size - bitmap.width * scale) / 2, (size - bitmap.height * scale) / 2, bitmap.width * scale, bitmap.height * scale); bitmap.close();
      blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!isCurrent()) return;
    }
    entry.tokenURL = URL.createObjectURL(blob);
    const texture = new B.Texture(entry.tokenURL, host.scene, false, true, B.Texture.TRILINEAR_SAMPLINGMODE);
    texture.hasAlpha = true; texture.wrapU = texture.wrapV = B.Texture.CLAMP_ADDRESSMODE;
    material.diffuseTexture = material.emissiveTexture = texture; material.useAlphaFromDiffuseTexture = true;
  } else {
    const canvas = document.createElement?.('canvas');
    if (canvas?.getContext) {
      canvas.width = canvas.height = 256; const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#263f50'; ctx.beginPath(); ctx.arc(128, 128, 118, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#e9ba82'; ctx.lineWidth = 8; ctx.stroke();
      ctx.fillStyle = '#e9ba82'; ctx.beginPath(); ctx.moveTo(128, 5); ctx.lineTo(112, 29); ctx.lineTo(144, 29); ctx.fill();
      ctx.fillStyle = '#f0ece4'; ctx.font = '600 76px "Segoe UI",sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const initials = (entry.record.name || '?').trim().split(/\s+/).slice(0, 2).map(word => [...word][0]).join('').toLocaleUpperCase();
      ctx.fillText(initials, 128, 133, 190);
      const texture = new B.DynamicTexture(`token-label:${entry.record.id}`, canvas, host.scene, false);
      texture.update(true);
      texture.hasAlpha = true; material.diffuseTexture = material.emissiveTexture = texture; material.useAlphaFromDiffuseTexture = true;
    } else material.emissiveColor = color('#8fb7ca');
  }
}
export function updateToken(entry, record, host) {
  entry.record = structuredClone(record);
  const { x = 0, y = 0, z = 0 } = record.position || {};
  entry.root.position.set(x, host.is2d ? 0 : y + (record.elevation || 0), z);
  entry.root.rotation.y = (record.rotation || 0) * Math.PI / 180;
  entry.root.scaling.setAll(record.scale || 1); entry.root.setEnabled(record.visible !== false);
  if (entry.ring) entry.ring.position.y = .07;
}
