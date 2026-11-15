import test from 'node:test';
import assert from 'node:assert/strict';
import { softDetent, dragRotation, dragScale } from '../src/core/detents.js';
import { makeScene,makeFigure } from '../src/core/project.js';
import { createCommands } from '../src/core/commands.js';
import { updateProject, visibleProject, validateProject } from '../server/roomPolicy.mjs';

test('detents have a continuous shelf, smooth release and precise values beyond the shelf',()=>{
  assert.equal(softDetent(29.5,15,1.2),30);assert.equal(softDetent(30.8,15,1.2),30);
  let previous=-Infinity;
  for(let v=0;v<180;v+=.001){const out=softDetent(v,15,1.2);assert.ok(out>=previous-1e-8);assert.ok(out-previous<.003||previous===-Infinity);previous=out;}
  assert.equal(dragRotation(31,0),31); assert.equal(dragScale(1.23,0),1.23);
  assert.equal(dragRotation(0,79),30); assert.ok(dragRotation(0,92)>31);
  assert.ok(dragScale(1,40)>1);assert.ok(dragScale(1,-40)<1);
});
test('lock blocks movement in commands and server; labels and visibility stay synchronized',()=>{
  const scene=makeScene('Locks'),figure=makeFigure('stock','Shared',{x:1.2,z:3.3});figure.locked=true;figure.label='Guard <script>plain text</script>';scene.figures=[figure];
  const project={version:1,activeId:scene.id,scenes:[scene]},state={project,active:scene},commands=createCommands(state);
  commands.updateFigure(figure.id,{position:{x:5,y:0,z:7}});commands.snapFigure(figure.id);assert.equal(figure.position.x,1.2);
  const move={scope:'figure',sceneId:scene.id,id:figure.id,patch:{position:{x:5,y:0,z:7}}};
  assert.throws(()=>updateProject(project,[move],'player'));assert.throws(()=>updateProject(project,[move],'gm'));
  const publicFigure=visibleProject(project,'player').scenes[0].figures[0];assert.equal(publicFigure.locked,true);assert.equal(publicFigure.label,figure.label);
  assert.throws(()=>updateProject(project,[{...move,patch:{locked:false}}],'player'));
  const renamed=updateProject(project,[{...move,patch:{label:'Another label'}}],'player');assert.equal(renamed.scenes[0].figures[0].position.x,1.2);
  figure.visible=false;assert.equal(visibleProject(project,'player').scenes[0].figures.length,0);
  figure.label='x'.repeat(201);assert.throws(()=>validateProject(project));
});
