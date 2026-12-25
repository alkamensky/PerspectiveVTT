import assert from 'node:assert/strict';
import {join} from 'node:path';

export async function handlesScenario({page,player,screenPoint,currentProject,waitSaved,flatId,tokenId,mapTile,root,drag}) {
  const active=()=>currentProject().then(p=>p.scenes.find(s=>s.id===flatId));
  const select=async(id,maps=false)=>{
    await page.locator(maps?'[data-tool=maps]':'[data-tool=select]').click();
    const f=(await active()).figures.find(f=>f.id===id),point=await screenPoint(page,f.position);await page.mouse.click(point.x,point.y);await page.locator('#handle-turn').waitFor();
  };
  const figure=async id=>(await active()).figures.find(f=>f.id===id);
  const before=await figure(tokenId);await select(tokenId);
  assert.equal(await page.locator('#handle-rotate-cw').count(),0);assert.equal(await page.locator('#handle-scale-up').count(),0);
  const pull=async(selector,dx)=>{const b=await page.locator(selector).boundingBox();await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await page.mouse.down();await page.mouse.move(b.x+b.width/2+dx,b.y+b.height/2,{steps:24});await page.mouse.up();};
  await pull('#handle-scale-right',45);await waitSaved(p=>p.scenes.find(s=>s.id===flatId).figures.find(f=>f.id===tokenId).scale>before.scale);
  const grown=await figure(tokenId);await pull('#handle-scale-left',45);
  await waitSaved(p=>p.scenes.find(s=>s.id===flatId).figures.find(f=>f.id===tokenId).scale<grown.scale);
  await pull('#handle-turn',80);await waitSaved(p=>p.scenes.find(s=>s.id===flatId).figures.find(f=>f.id===tokenId).rotation!==before.rotation);
  await page.locator('#handle-lock').click();await waitSaved(p=>p.scenes.find(s=>s.id===flatId).figures.find(f=>f.id===tokenId).locked===true);
  const locked=await figure(tokenId);await drag(page,locked.position,{x:locked.position.x+2,z:locked.position.z});await page.waitForTimeout(250);
  assert.deepEqual((await figure(tokenId)).position,locked.position);
  await select(tokenId);await page.locator('#handle-text').click();await page.locator('#token-text-input').fill('Страж <b>не HTML</b>');await page.locator('#token-text-form [type=submit]').click();
  await waitSaved(p=>p.scenes.find(s=>s.id===flatId).figures.find(f=>f.id===tokenId).label==='Страж <b>не HTML</b>');
  await player.locator('.object-label').filter({hasText:'Страж <b>не HTML</b>'}).waitFor();assert.equal(await player.locator('#object-labels b').count(),0);
  await page.locator('#handle-visible').click();await waitSaved(p=>p.scenes.find(s=>s.id===flatId).figures.find(f=>f.id===tokenId).visible===false);
  await player.waitForFunction(id=>!window.BABYLON.EngineStore.Instances.find(e=>e.getRenderingCanvas()?.id==='render-canvas').scenes[0].getTransformNodeByName('figure:'+id),tokenId);
  const ghost=await page.evaluate(id=>{const s=window.BABYLON.EngineStore.Instances.find(e=>e.getRenderingCanvas()?.id==='render-canvas').scenes[0];const m=s.getMeshByName('token:'+id);return {enabled:m.isEnabled(),opacity:m.visibility};},tokenId);
  assert.equal(ghost.enabled,true);assert.equal(ghost.opacity,.3);
  await page.screenshot({path:join(root,'artifacts','perspective-vtt-new-handles.png')});
  await page.locator('#handle-visible').click();await page.locator('#handle-lock').click();
  await page.locator('#selected-edit').click();for(const [field,value]of [['scale',before.scale],['rotation',before.rotation]]){await page.locator('#object-'+field).fill(String(value));await page.locator('#object-'+field).dispatchEvent('change');}await page.locator('#close-properties').click();
  await select(mapTile.id,true);await page.locator('#handle-lock').click();await page.locator('#handle-text').click();await page.locator('#token-text-input').fill('Восточный корпус');await page.locator('#token-text-form [type=submit]').click();
  await page.locator('#handle-visible').click();await waitSaved(p=>p.scenes.find(s=>s.id===flatId).figures.find(f=>f.id===mapTile.id).visible===false);
  await player.waitForFunction(id=>!window.BABYLON.EngineStore.Instances.find(e=>e.getRenderingCanvas()?.id==='render-canvas').scenes[0].getTransformNodeByName('figure:'+id),mapTile.id);
  await page.locator('#handle-visible').click();await page.locator('#handle-lock').click();await page.locator('[data-tool=select]').click();
  await waitSaved(p=>p.scenes.find(s=>s.id===flatId).figures.find(f=>f.id===mapTile.id).visible===true);
  console.log('Handles passed: mirrored drag scaling, rotation, lock, literal labels, GM ghost and player invisibility for tokens and maps.');
}

export async function modelHandlesScenario({page,player,currentProject,waitSaved,root}) {
  const project=await currentProject(),scene=project.scenes.find(s=>s.id===project.activeId),f=scene.figures.find(f=>f.kind==='glb');
  const point=await page.evaluate(id=>{
    const B=window.BABYLON,e=B.EngineStore.Instances.find(e=>e.getRenderingCanvas()?.id==='render-canvas'),s=e.scenes[0];
    const mesh=s.meshes.filter(m=>m.metadata?.figureId===id&&m.getTotalVertices()>0).sort((a,b)=>b.getTotalVertices()-a.getTotalVertices())[0];mesh.computeWorldMatrix(true);
    const p=B.Vector3.Project(mesh.getBoundingInfo().boundingBox.centerWorld,B.Matrix.Identity(),s.getTransformMatrix(),s.activeCamera.viewport.toGlobal(e.getRenderWidth(),e.getRenderHeight()));
    return {x:p.x,y:p.y};
  },f.id);
  await page.mouse.click(point.x,point.y);await page.locator('#handle-turn').waitFor();
  const turn = page.locator('#handle-turn');
  const box = await turn.boundingBox();
  const x = Math.round(box.x + box.width / 2), y = Math.round(box.y + box.height / 2);
  assert.equal(f.rotation, 0);
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (const [px, degrees] of [[39, 15], [72, 30], [86, 30], [100, 33], [75, 30]]) {
    await page.mouse.move(x + px, y);
    await page.waitForFunction(value => document.getElementById('handle-scale-label').textContent === value, degrees + '°');
    assert.equal(await turn.evaluate(button => button.classList.contains('is-detented')), degrees === 30);
  }
  await page.mouse.up();
  await waitSaved(p => p.scenes.find(s => s.id === scene.id).figures.find(x => x.id === f.id).rotation === 30);
  await player.waitForFunction(id => {
    const world = window.BABYLON.EngineStore.Instances.find(e => e.getRenderingCanvas()?.id === 'render-canvas').scenes[0];
    return Math.abs(world.getTransformNodeByName('figure:' + id).rotation.y - Math.PI / 6) < 1e-5;
  }, f.id);
  await page.locator('#handle-lock').click();await page.locator('#handle-text').click();await page.locator('#token-text-input').fill('3D-страж');await page.locator('#token-text-form [type=submit]').click();
  await page.locator('#handle-visible').click();
  await waitSaved(p=>p.scenes.find(s=>s.id===scene.id).figures.find(x=>x.id===f.id).visible===false);
  await player.waitForFunction(id=>!window.BABYLON.EngineStore.Instances.find(e=>e.getRenderingCanvas()?.id==='render-canvas').scenes[0].getTransformNodeByName('figure:'+id),f.id);
  const opacity=await page.evaluate(id=>window.BABYLON.EngineStore.Instances.find(e=>e.getRenderingCanvas()?.id==='render-canvas').scenes[0].meshes.find(m=>m.metadata?.figureId===id).visibility,f.id);assert.equal(opacity,.3);
  await page.screenshot({path:join(root,'artifacts','perspective-vtt-handles-3d.png')});
  await page.locator('#handle-visible').click();await page.locator('#handle-lock').click();
  await player.locator('.object-label').filter({hasText:'3D-страж'}).waitFor();
  console.log('3D handles passed: GLB ghost, player invisibility, lock and shared caption.');
}
