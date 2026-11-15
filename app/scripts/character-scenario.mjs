import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';

export async function characterScenario({ page, root, temp, currentProject, waitSaved, flatId, tokenId }) {
  const before = (await currentProject()).scenes.find(s => s.id === flatId).figures.find(f => f.id === tokenId);
  await page.locator('#dock-library').click(); await page.locator('[data-library-category=characters]').click();
  const card = page.locator('.library-asset-card').filter({ hasText: 'Разведчик' });
  if (!await card.count()) await page.locator('.library-folder-card').filter({hasText:'Отряд'}).click();
  await card.locator('.character-edit').click();
  await page.locator('[data-character-file="3d"]').setInputFiles(join(root,'examples','demo-animated-robot.glb'));
  let saved = await waitSaved(p => p.characters?.some(c => c.id === before.characterId && c.modelAssetId));
  const profile = saved.characters.find(c => c.id === before.characterId);
  assert.equal(profile.tokenAssetId, before.assetId);
  await page.locator('#character-fit').selectOption('cover');
  await waitSaved(p => p.characters.find(c => c.id === profile.id).tokenFit === 'cover');
  await page.locator('[data-character-close]').click();
  const bytes = (await readFile(join(temp, 'east.png'))).toString('base64');
  await card.evaluate((element, bytes) => {
    const transfer = new DataTransfer(); transfer.items.add(new File([Uint8Array.from(atob(bytes),c=>c.charCodeAt(0))], 'portrait.png', {type:'image/png'}));
    element.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer}));
  }, bytes);
  saved = await waitSaved(p => p.characters.find(c => c.id === profile.id).tokenAssetId !== before.assetId);
  assert.equal(await page.locator('#asset-add-backdrop').isVisible(), false, 'Drop on a character must attach directly');
  const after = saved.scenes.find(s=>s.id===flatId).figures.find(f=>f.id===tokenId);
  assert.deepEqual(after.position,before.position); assert.equal(after.scale,before.scale); assert.equal(after.rotation,before.rotation);
  assert.equal(after.appearance.modelAssetId,profile.modelAssetId); assert.notEqual(after.appearance.tokenAssetId,before.assetId);
  assert.equal(await card.count(),1);
  await card.locator('.character-edit').click(); await card.locator('img.content-preview').waitFor();
  await page.screenshot({path:join(root,'artifacts','perspective-vtt-character.png')});
  await page.locator('[data-character-close]').click();
  // A model-only import generates its own portrait and hides that technical image as a separate card.
  await page.locator('#library-add').click(); await page.locator('#asset-batch-input').setInputFiles(join(root,'examples','demo-animated-robot.glb'));
  await page.locator('#asset-import-name').fill('Автопортрет'); await page.locator('#add-assets-form [type=submit]').click();
  await page.locator('#asset-add-backdrop').waitFor({state:'hidden'});
  saved = await waitSaved(p=>p.characters.some(c=>c.name==='Автопортрет' && c.autoPortrait && c.tokenAssetId));
  assert.equal(await page.locator('.library-asset-card').filter({hasText:'Автопортрет'}).count(),1);
  const auto = saved.characters.find(c=>c.name==='Автопортрет'); assert.notEqual(auto.tokenAssetId,auto.modelAssetId);
  // One PNG + one GLB produces exactly one new profile through the existing import form.
  const png = await page.evaluate(() => {const c=document.createElement('canvas');c.width=c.height=64;const x=c.getContext('2d');x.fillStyle='#914222';x.fillRect(0,0,64,64);return c.toDataURL('image/png').split(',')[1];});
  const pairPath=join(temp,'paired.png'); await writeFile(pairPath,Buffer.from(png,'base64'));
  const count = saved.characters.length;
  await page.locator('#library-add').click(); await page.locator('#asset-batch-input').setInputFiles([pairPath,join(root,'examples','demo-animated-robot.glb')]);
  await page.locator('#asset-import-name').fill('Пара'); await page.locator('#add-assets-form [type=submit]').click();
  await page.locator('#asset-add-backdrop').waitFor({state:'hidden'});
  saved=await waitSaved(p=>p.characters.some(c=>c.name==='Пара' && c.tokenAssetId && c.modelAssetId));
  assert.equal(saved.characters.length,count+1); assert.equal(await page.locator('.library-asset-card').filter({hasText:'Пара'}).count(),1);
  await page.locator('#close-library').click();
  console.log('Characters passed: attach GLB, direct file drop, crop, preserved instances, automatic portrait and paired import.');
}
