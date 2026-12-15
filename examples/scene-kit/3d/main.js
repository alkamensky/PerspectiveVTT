import * as T from 'three';
import { canvas, lights, pins } from '../game.js';

const renderer = new T.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = T.PCFSoftShadowMap;
const world = new T.Scene();
world.background = new T.Color(0xffcdac);
world.fog = new T.FogExp2(0xffdbbb, .017);
const camera = new T.OrthographicCamera(-10, 10, 6, -6, .1, 100);
const sun = new T.DirectionalLight(0xffdfae, 2.6);
sun.position.set(-8, 15, -6);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
Object.assign(sun.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12 });
sun.shadow.normalBias = .025;
world.add(sun, new T.HemisphereLight(0xfff8ec, 0x8791b5, 1.65));

const materials = new Map();
function shape(parent, geometry, color, x, y, z) {
  if (!materials.has(color)) materials.set(color, new T.MeshStandardMaterial({ color, flatShading: true }));
  const mesh = new T.Mesh(geometry, materials.get(color));
  mesh.position.set(x, y, z); mesh.castShadow = mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}
const post = (parent, x, y, z, top, base, height, color, sides = 8) =>
  shape(parent, new T.CylinderGeometry(top, base, height, sides), color, x, y, z);
const box = (parent, x, y, z, w, h, d, color) => shape(parent, new T.BoxGeometry(w, h, d), color, x, y, z);
const foam = [];
const water = shape(world, new T.PlaneGeometry(130, 130), 0x238599, 0, 0, 0);
water.rotation.x = -Math.PI / 2;
water.castShadow = false;
for (let i = 1; i < 300; i++) {
  const x = Math.sin(i * 43.81) * 13, z = Math.sin(i * 357.11) * 12;
  const wave = box(world, x, .02, z, .1 + .25 * (i % 3), .018, .042, i % 4 ? 0x6bbec0 : 0xe7f7dc);
  wave.castShadow = false;
  foam.push(wave);
}
const lamps = [], beams = [];
function island(x, z, size, i) {
  const land = new T.Group(); world.add(land); land.position.set(x, 0, z); land.scale.setScalar(size);
  const rock = new T.DodecahedronGeometry(1, 0);
  post(land, 0, .06, 0, 2.35, 2.5, .15, 0x9cdbba, 14);
  post(land, 0, .36, 0, 1.82, 2.22, .62, 0xb47c65);
  post(land, 0, .7, 0, 1.72, 1.82, .18, 0xa2b966);
  for (let j = 0; j < 17; j++) {
    const a = j * 2.4 + i;
    const stone = shape(land, rock, j % 3 ? 0x846963 : 0x515266, 1.97 * Math.sin(a), .28, 1.97 * Math.cos(a));
    stone.scale.set(.4, .25 + .22 * Math.cos(j * 7) ** 2, .49);
    if (j % 2 || Math.cos(a) > .53) continue;
    const u = 1.27 * Math.sin(a), v = 1.27 * Math.cos(a);
    post(land, u, 1, v, .07, .1, .6, 0x823b2f);
    post(land, u, 1.47, v, .02, .38, 1.2 + .4 * Math.sin(j * 5), j % 3 ? 0x266759 : 0x234654, 6);
  }
  for (let j = 0; j < 10; j++) box(land, 0, .58, 1.9 + j * .19, .62, .09, .17, 0xbd7450);
  for (const u of [-.25, .25]) for (const v of [2.4, 3.5]) post(land, u, .38, v, .07, .07, .9, 0x674035);
  for (let j = 0; j < 4; j++) post(land, 0, 1.02 + j * .48, 0, .49 - j * .05, .54 - j * .05, .48, j % 2 ? 0xd74532 : 0xffecd4, 12);
  box(land, 0, 1.04, .51, .27, .49, .08, 0x362b3b);
  post(land, 0, 2.77, 0, .57, .53, .15, 0x343448);
  const lamp = post(land, 0, 3.06, 0, .34, .34, .5, 0x346378);
  lamp.material = lamp.material.clone();
  lamps.push(lamp);
  post(land, 0, 3.5, 0, .05, .55, .4, 0xc13e28);
  post(land, 0, 3.79, 0, .025, .04, .23, 0x502630);
  const pivot = new T.Group(); land.add(pivot); pivot.position.y = 3.06;
  const beam = new T.Mesh(new T.ConeGeometry(.54, 4.5, 14), new T.MeshBasicMaterial({ color: 0xffe6a1, transparent: true, opacity: .25, depthWrite: false }));
  beam.position.x = 2.25; beam.rotation.z = Math.PI / 2; pivot.add(beam);
  beams.push(pivot);
}
island(-5, 1.1, 1, 1); island(0, -3.2, .84, 2); island(5, .65, 1.13, 3);
const boat = new T.Group(); world.add(boat);
box(boat, 0, .17, 0, 1.25, .32, .48, 0x633839);
post(boat, 0, .97, 0, .03, .04, 1.5, 0x53334a);
const sail = new T.Shape(); sail.moveTo(.04, .48); sail.lineTo(.65, .48); sail.lineTo(.04, 1.66);
shape(boat, new T.ExtrudeGeometry(sail, { depth: .04, bevelEnabled: false }), 0xfff6df, 0, 0, 0);
function resize() {
  const aspect = innerWidth / innerHeight, h = Math.max(6, 9.6 / aspect);
  Object.assign(camera, { left: -h * aspect, right: h * aspect, top: h, bottom: -h });
  camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight, false);
}
addEventListener('resize', resize); resize();
const point = new T.Vector3();
renderer.setAnimationLoop(ms => {
  const t = ms / 1000;
  camera.position.set(1.7 * Math.sin(t * .22), 12, 19);
  camera.lookAt(0, .43, .5);
  camera.updateMatrixWorld();
  boat.position.set(1.9 * Math.sin(t * .28), .05 * Math.sin(t * 2), 3);
  boat.rotation.z = .07 * Math.cos(t * 2);
  foam.forEach((wave, i) => { wave.scale.x = .64 + .48 * Math.cos(t * 1.7 + i); });
  lamps.forEach((lamp, i) => {
    lamp.material.emissive.setHex(lights[i] ? 0xffd260 : 0x000000);
    beams[i].visible = lights[i]; beams[i].rotation.y = t * .6 + i * 2.2;
    lamp.getWorldPosition(point).project(camera);
    pins[i].style.left = (point.x + 1) * .5 * innerWidth + 'px';
    pins[i].style.top = (1 - point.y) * .5 * innerHeight + 'px';
  });
  renderer.render(world, camera);
});
