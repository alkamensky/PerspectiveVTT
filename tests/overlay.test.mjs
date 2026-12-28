import test from 'node:test';
import assert from 'node:assert/strict';
import { overlayPositions } from '../src/overlayMath.js';

test('screen controls stay above, left, right and below a projected figure', () => {
  const layout = overlayPositions({minX:380,maxX:420,minY:250,maxY:350},1000,800,280);
  assert.ok(layout);
  assert.equal(layout.turn.x,400);
  assert.ok(layout.turn.y < 300);
  assert.ok(layout.left.x < 400 && layout.right.x > 400);
  assert.equal(layout.left.y,layout.right.y);
  assert.ok(layout.actions.y > 300);
  assert.equal(layout.actions.x,400);
});

test('handles remain inside viewport at edges', () => {
  const layout = overlayPositions({minX:2,maxX:20,minY:5,maxY:44},600,600,100);
  for (const position of Object.values(layout)) {
    assert.ok(position.x >= 0 && position.x <= 600);
    assert.ok(position.y >= 0 && position.y <= 500);
  }
});

test('a full action row fits at both edges without hiding behind the tool rail', () => {
  for (const width of [320, 390, 1280]) for (const x of [0, width - 8]) {
    const { actions } = overlayPositions({ minX:x, maxX:x+8, minY:500, maxY:530 }, width, 640, 60);
    assert.ok(actions.x >= 114 && actions.x <= width - 114 - (width <= 760 ? 64 : 90));
    assert.ok(actions.y <= 640 - 60 - 24);
  }
});

test('selection is hidden behind the lower shelf or beyond the viewport', () => {
  assert.equal(overlayPositions({minX:50,maxX:100,minY:550,maxY:580},800,800,280),null);
  assert.equal(overlayPositions({minX:-300,maxX:-200,minY:100,maxY:150},800,800,0),null);
  assert.equal(overlayPositions(null,800,800,0),null);
});

test('return to table leaves follow without deleting the selected figure', async () => {
  globalThis.window={ BABYLON: {} };
  const { CameraController }=await import('../src/view/camera.js');
  let changed=false, fitted=false;
  globalThis.document = { pointerLockElement: null };
  const context={ cameraMode:'follow', host: { canvas: {} }, clearMovement(){}, releaseLook(){}, setCameraMode(mode){ assert.equal(mode,'free'); changed=true; this.cameraMode=mode; }, fitCamera(){ fitted=true; }};
  assert.equal(CameraController.prototype.returnToTable.call(context),true);
  assert.equal(changed,true);
  assert.equal(fitted,false);
  changed=false;fitted=false;
  assert.equal(CameraController.prototype.returnToTable.call(context),false);
  assert.equal(changed,false);
});
