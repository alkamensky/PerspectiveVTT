import { babylon as B } from './engine.js';
import { gridParameters, gridShader } from './gridShader.js';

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
    uniform vec4 gridSpec;
    ${gridShader}
    void main() {
      vec4 ink = pvttGrid(worldXZ, gridSpec, vec2(0.));
      if (ink.a < .01) discard;
      gl_FragColor = ink;
    }`;
  const material = new B.ShaderMaterial('shared-map-grid', host.scene, { vertex: 'perspectiveGrid', fragment: 'perspectiveGrid' }, {
    attributes: ['position'], uniforms: ['world', 'worldViewProjection', 'gridSpec'], needAlphaBlending: true,
  });
  material.backFaceCulling = false; material.disableDepthWrite = true;
  updateFlatGrid(material, host.config);
  return material;
}
export function updateFlatGrid(material, config) {
  if (!material) return;
  material.setVector4('gridSpec', new B.Vector4(...gridParameters(config)));
}
export function makeFlatGrid(host, width, height, parent = null) {
  const mesh = B.MeshBuilder.CreateGround('map-grid', { width, height }, host.scene);
  mesh.parent = parent; mesh.position.y = .025;
  mesh.material = host.board.gridMaterial; mesh.isPickable = false;
  mesh.isVisible = host.config.showGrid !== false;
  return mesh;
}
