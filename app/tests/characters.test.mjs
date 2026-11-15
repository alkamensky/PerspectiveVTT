import test from 'node:test';
import assert from 'node:assert/strict';
import { characterCards, characterDescriptor, characterVisual, syncCharacterInstances } from '../src/core/characters.js';
import { makeScene, makeFigure } from '../src/core/project.js';
import { assetReferences } from '../src/network/protocol.js';
import { validateProject, visibleProject, updateProject } from '../server/roomPolicy.mjs';

test('one card joins image and model without deleting assets; legacy assets stay usable', () => {
  const profile = { id: 'hero', name: 'Hero', modelAssetId: 'model', tokenAssetId: 'portrait' };
  const project = { characters: [profile] }, assets = [{ id: 'model', kind: 'figure', name: 'hero.glb' }, { id: 'portrait', kind: 'figure', name: 'hero.png', mediaType: 'image' }, { id: 'other', kind: 'figure', name: 'other.glb' }];
  const cards = characterCards(project, assets); assert.equal(cards.length, 2); assert.equal(assets.length, 3);
  assert.equal(characterDescriptor(cards[0], true).id, 'portrait'); assert.equal(characterDescriptor(cards[0], false).id, 'model');
  assert.equal(characterDescriptor(cards[1], false).id, 'other');
});
test('appearance changes preserve instance identity, positions, HP and individual scale', () => {
  const scene = makeScene(), a = makeFigure('glb','Goblin', {x:2,y:3,z:4},'model'), b = { ...structuredClone(a), id:'second', position:{x:7,y:0,z:8}, extensionData:{hp:3} };
  a.extensionData={hp:9}; a.scale=2; scene.figures=[a,b]; const project={version:1,activeId:scene.id,scenes:[scene]};
  const profile={id:'goblin',name:'Goblin',modelAssetId:'model',tokenAssetId:'portrait'};
  syncCharacterInstances(project, profile); assert.equal(a.characterId,'goblin'); assert.equal(a.scale,2); assert.equal(a.extensionData.hp,9); assert.equal(b.extensionData.hp,3);
  assert.deepEqual(a.position,{x:2,y:3,z:4});
  assert.equal(characterVisual(a,true).assetId,'portrait'); assert.equal(characterVisual(a,false).assetId,'model'); assert.equal(a.assetId,'model');
  project.characters=[profile]; scene.config.perspective='2d'; validateProject(project);
  const publicProject=visibleProject(project,'player'); assert.equal(publicProject.characters,undefined); assert.equal(publicProject.scenes[0].figures[0].appearance.tokenAssetId,'portrait');
  assert.deepEqual([...assetReferences(publicProject)],['portrait']); scene.config.perspective='3d'; assert.ok(assetReferences(project).has('model'));
  assert.throws(()=>updateProject(project,[{scope:'figure',sceneId:scene.id,id:a.id,patch:{appearance:{modelAssetId:'secret'}}}],'player'));
  project.characters.push(profile); assert.throws(()=>validateProject(project));
});
