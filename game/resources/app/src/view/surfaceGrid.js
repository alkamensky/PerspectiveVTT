import { babylon as B } from './engine.js';
import { gridShader } from './gridShader.js';

// An imported model may share a material with a prop, a character and the map.
// Choose the strength per draw, never on the shared template.
export function gridStrength(host, mesh) {
  if (host.config.showGrid === false || host.isGame || host.config.perspective === 'package') return 0;
  const entry = host.entries.get(mesh.metadata?.figureId);
  if (entry && !entry.isMapTile) return entry.record.category === 'props' ? .1 : 0;
  return mesh.metadata?.surface ? 1 : 0;
}

class SurfaceGrid extends B.MaterialPluginBase {
  constructor(material, host) {
    super(material, 'PerspectiveGrid', 210, {});
    this.host = host;
    this.doNotSerialize = true;
    this.registerForExtraEvents = true;
    this._enable(true);
  }

  getClassName() { return 'PerspectiveGrid'; }

  getUniforms() {
    return {
      ubo: [{ name: 'pvttSpec', size: 4, type: 'vec4' }, { name: 'pvttStyle', size: 4, type: 'vec4' }],
      fragment: '#ifndef WEBGL2\nuniform vec4 pvttSpec;\nuniform vec4 pvttStyle;\n#endif',
    };
  }

  hardBindForSubMesh(buffer, scene, engine, subMesh) {
    const host = this.host, mesh = subMesh.getMesh();
    const strength = gridStrength(host, mesh);
    const entry = host.entries.get(mesh.metadata?.figureId);
    buffer.updateFloat4('pvttSpec', ...host.board.gridSpec);
    buffer.updateFloat4('pvttStyle', host.is2d ? 0 : host.config.cols, host.is2d ? 0 : host.config.rows,
      strength, entry?.root.position.y ?? 0);
  }

  getCustomCode(stage) {
    if (stage !== 'fragment') return null;
    const target = this._material instanceof B.StandardMaterial ? 'color' : 'finalColor';
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: gridShader,
      CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: `
        if (pvttStyle.z > 0.) {
          vec2 tableXZ = vPositionW.xz;
          float strength = pvttStyle.z;
          if (strength < 1.) {
            // Trace through a prop to its support plane. Do not bend the lines
            // around its silhouette or repeat them on each vertical face.
            if (pvttStyle.x > 0.) {
              vec3 ray = vPositionW - vEyePosition.xyz;
              float t = (pvttStyle.w - vEyePosition.y) / min(ray.y, -.0001);
              tableXZ = vEyePosition.xz + ray.xz * t;
              if (ray.y >= 0. || t < 0.) strength = 0.;
            }
          } else {
            // Steep scenery baked into the map has no separate prop record.
            vec3 normal = cross(dFdx(vPositionW), dFdy(vPositionW));
            float up = abs(normal.y) / max(length(normal), 1.e-12);
            strength *= mix(.1, 1., smoothstep(.60, .85, up));
          }
          vec4 gridInk = pvttGrid(tableXZ, pvttSpec, pvttStyle.xy);
          ${target}.rgb = mix(${target}.rgb, gridInk.rgb, gridInk.a * strength);
        }`,
    };
  }
}

export function enableSurfaceGrid(mesh, host) {
  const materials = mesh.material?.subMaterials || [mesh.material];
  for (const material of materials) {
    if (!(material instanceof B.StandardMaterial || material instanceof B.PBRBaseMaterial)) continue;
    if (!material.pluginManager?.getPlugin('PerspectiveGrid')) new SurfaceGrid(material, host);
  }
}
