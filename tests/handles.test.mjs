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
  assert.equal(dragScale(1.23,0),1.23);
  assert.ok(dragScale(1,40)>1);assert.ok(dragScale(1,-40)<1);
});
test('table rotation holds every 30 degrees and releases progressively, without a stop at 15', () => {
  for (let angle = 0; angle < 360; angle += 30) {
    for (const sign of [-1, 1]) {
      const start = angle - sign * 30;
      for (let dx = 71; dx <= 87; dx++) assert.equal(dragRotation(start, sign * dx), angle);
      assert.equal(dragRotation(angle - sign * .0358, sign * 2), angle);
      assert.equal(dragRotation(angle - sign, sign * 6), angle);
    }
  }
  assert.ok(dragRotation(0, 37) < 15);
  assert.ok(dragRotation(0, 42) > 15);
  const ramp = [0, 10, 20, 30].map(dx => dragRotation(0, dx));
  assert.equal(ramp[1], 0);
  assert.ok(ramp[2] > 0 && ramp[3] - ramp[2] > ramp[2]);
});
test('dragging either way visits every whole degree without jumps or reversals, including across zero', () => {
  for (const start of [0, 1, 14, 15, 23, 29, 29.9642, 30.0458, 359]) {
    assert.equal(dragRotation(start, 0), Math.round(start));
    for (const sign of [-1, 1]) {
      let prev = dragRotation(start, 0), travel = 0;
      for (let px = 1; px <= 960; px++) {
        const next = dragRotation(start, sign * px);
        assert.ok(Number.isInteger(next) && next >= 0 && next < 360);
        const step = ((next - prev) * sign + 360) % 360;
        assert.ok(step <= 1, `${start}° at ${px} px: ${prev} → ${next}`);
        travel += step; prev = next;
      }
      assert.ok(travel >= 360);
    }
  }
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
