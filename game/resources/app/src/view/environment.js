import { babylon as B } from './engine.js';

const WIDTH = 2048, HEIGHT = 1024;
let panorama = null;

// Built once, with a fixed seed: the same sky for every scene, entirely offline.
function spacePixels() {
  if (panorama) return panorama;
  const pixels = new Uint8Array(WIDTH * HEIGHT * 3);
  for (let row = 0; row < HEIGHT; row++) {
    const latitude = Math.PI * (row + .5) / HEIGHT;
    const ring = Math.sin(latitude), y = Math.cos(latitude);
    for (let col = 0; col < WIDTH; col++) {
      const longitude = Math.PI * 2 * col / WIDTH;
      const x = ring * Math.cos(longitude), z = ring * Math.sin(longitude);
      const band = Math.exp(-Math.pow((y * .8 + x * .32 + z * .12 + Math.sin(x * 4 - z * 3) * .12) / .32, 2));
      const cloud = (.5 + .5 * Math.sin(x * 8 + y * 5 + Math.sin(z * 6))) * (.6 + .4 * Math.sin(z * 13 - y * 11 + Math.sin(x * 10)));
      const wisps = .5 + .5 * Math.sin(x * 36 + z * 18 + Math.sin(y * 24));
      const glow = band * cloud, purple = .5 + .5 * Math.sin(x * 3 - z * 4);
      const i = (row * WIDTH + col) * 3;
      pixels[i] = 3 + glow * (10 + purple * 16) + wisps * band * 2;
      pixels[i + 1] = 5 + glow * (12 - purple * 4);
      pixels[i + 2] = 11 + glow * 31 + wisps * band * 4;
    }
  }
  let seed = 912873;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  for (let star = 0; star < 6500; star++) {
    const x = Math.floor(random() * WIDTH);
    const y = Math.floor(Math.acos(random() * 2 - 1) / Math.PI * HEIGHT);
    const bright = random(), radius = bright > .985 ? 3 : bright > .88 ? 1 : 0;
    const strength = 55 + Math.pow(bright, 2) * 195;
    const tint = random(), color = tint < .2 ? [1, .78, .58] : tint > .78 ? [.68, .82, 1] : [.9, .94, 1];
    for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
      const row = y + dy;
      if (row < 0 || row >= HEIGHT) continue;
      const intensity = Math.exp(-(dx * dx + dy * dy) / (radius === 3 ? 2 : .6));
      const i = (row * WIDTH + (x + dx + WIDTH) % WIDTH) * 3;
      for (let channel = 0; channel < 3; channel++) pixels[i + channel] = Math.min(255, pixels[i + channel] + strength * color[channel] * intensity);
    }
  }
  panorama = pixels; return panorama;
}

export class SpaceEnvironment {
  constructor(scene) {
    this.texture = B.RawTexture.CreateRGBTexture(spacePixels(), WIDTH, HEIGHT, scene, false, false, B.Texture.BILINEAR_SAMPLINGMODE);
    this.texture.name = 'space-panorama';
    this.texture.wrapU = B.Texture.WRAP_ADDRESSMODE; this.texture.wrapV = B.Texture.CLAMP_ADDRESSMODE;
    this.material = new B.StandardMaterial('space-background-material', scene);
    this.material.disableLighting = true;
    this.material.disableDepthWrite = true;
    this.material.diffuseColor = B.Color3.Black(); this.material.specularColor = B.Color3.Black();
    this.material.emissiveTexture = this.texture;
    this.mesh = B.MeshBuilder.CreateSphere('space-background', { diameter: 1800, segments: 32, sideOrientation: B.Mesh.BACKSIDE }, scene);
    this.mesh.material = this.material;
    this.mesh.infiniteDistance = true;
    this.mesh.isPickable = false;
    this.mesh.alwaysSelectAsActiveMesh = true;
    this.mesh.applyFog = false;
  }
  dispose() { this.mesh.dispose(); this.material.dispose(); this.texture.dispose(); }
}
