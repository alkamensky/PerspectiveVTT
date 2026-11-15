import { babylon as B } from './engine.js';
import { gridCellSize, gridOrigin } from '../grids.js';

// A shared world-space lattice, clipped by each map's rectangle. Geometry stays
// constant even for millions of cells; derivatives keep lines legible when zooming.
export function flatGridMaterial(host) {
  B.Effect.ShadersStore.perspectiveGridVertexShader = `precision highp float;
    attribute vec3 position;
    uniform mat4 world; uniform mat4 worldViewProjection;
    varying vec2 worldXZ;
    void main() { worldXZ = (world * vec4(position, 1.)).xz; gl_Position = worldViewProjection * vec4(position, 1.); }`;
  B.Effect.ShadersStore.perspectiveGridFragmentShader = `#extension GL_OES_standard_derivatives : enable
    precision highp float;
    varying vec2 worldXZ;
    uniform vec2 origin; uniform float cellSize; uniform float hexGrid;
    void main() {
      vec2 p = (worldXZ - origin) / cellSize;
      float edge;
      if (hexGrid > .5) {
        vec2 period = vec2(1., 1.73205080757);
        vec2 a = mod(p + period * .5, period) - period * .5;
        vec2 b = mod(p, period) - period * .5;
        vec2 q = dot(a,a) < dot(b,b) ? a : b;
        q = abs(q);
        edge = abs(.5 - max(q.x, dot(q, vec2(.5, .86602540378))));
      } else { vec2 q = abs(fract(p) - .5); edge = .5 - max(q.x, q.y); }
      float pixel = max(max(length(dFdx(p)), length(dFdy(p))), .00001);
      float alpha = 1. - smoothstep(pixel * .25, pixel * 1.25, edge);
      float pixelsPerCell = 1. / max(length(dFdx(p)), length(dFdy(p)));
      alpha *= smoothstep(3., 7., pixelsPerCell);
      if (alpha < .01) discard;
      gl_FragColor = vec4(.20, .29, .38, alpha * .72);
    }`;
  const material = new B.ShaderMaterial('shared-map-grid', host.scene, { vertex: 'perspectiveGrid', fragment: 'perspectiveGrid' }, {
    attributes: ['position'], uniforms: ['world', 'worldViewProjection', 'origin', 'cellSize', 'hexGrid'], needAlphaBlending: true,
  });
  material.backFaceCulling = false; material.disableDepthWrite = true;
  updateFlatGrid(material, host.config);
  return material;
}
export function updateFlatGrid(material, config) {
  if (!material) return;
  const origin = gridOrigin(config);
  material.setVector2('origin', new B.Vector2(origin.x, origin.z));
  material.setFloat('cellSize', gridCellSize(config)); material.setFloat('hexGrid', config.grid === 'hex' ? 1 : 0);
}
export function makeFlatGrid(host, width, height, parent = null) {
  const mesh = B.MeshBuilder.CreateGround('map-grid', { width, height }, host.scene);
  mesh.parent = parent; mesh.position.y = .025;
  mesh.material = host.board.gridMaterial; mesh.isPickable = false;
  mesh.isVisible = host.config.showGrid !== false;
  return mesh;
}
