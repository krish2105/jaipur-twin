/**
 * Road ribbons on the GPU (docs/05 section 11): one mesh per tile for roads, one for bridges,
 * draped on the terrain in the vertex shader and pulled a little toward the eye so they never
 * fight the ground. Colour by class from `manifest.road_classes`: asphalt for the main classes,
 * paving for pedestrian streets, earth for tracks, ballast and rails for railway.
 */

import { BufferAttribute, BufferGeometry, DoubleSide, Mesh, ShaderMaterial, Sphere, Vector3, type DataTexture } from 'three';
import type { RibbonMesh } from './roads';
import { FOG, HEIGHT_SAMPLER, LIGHT_UNIFORMS, SHADOW, type SharedLight } from './shaders';

const vertex = /* glsl */ `
  precision highp float;
  in vec4 aRoad;
  in float aAlong;
  #ifdef BRIDGE
  in vec4 aSpan;
  in float aLen;
  #endif
  ${HEIGHT_SAMPLER}
  out vec3 vWorld;
  out float vAcross;
  out float vAlong;
  flat out float vClass;
  flat out float vWidth;

  void main() {
    vec4 world = modelMatrix * vec4(position.x, 0.0, position.z, 1.0);
    vec2 g = vec2(world.x, -world.z);
    float ground = heightAt(g);
    #ifdef BRIDGE
    vec3 a = (modelMatrix * vec4(aSpan.x, 0.0, aSpan.y, 1.0)).xyz;
    vec3 b = (modelMatrix * vec4(aSpan.z, 0.0, aSpan.w, 1.0)).xyz;
    float t = clamp(aAlong / max(aLen, 1.0), 0.0, 1.0);
    float deck = mix(heightAt(vec2(a.x, -a.z)), heightAt(vec2(b.x, -b.z)), t);
    float ramp = smoothstep(0.0, 60.0, aAlong) * smoothstep(0.0, 60.0, aLen - aAlong);
    world.y = max(deck + position.y * 6.0 * ramp + 0.6, ground + 0.35);
    #else
    world.y = ground + 0.25;
    #endif
    vec4 mv = viewMatrix * world;
    // Pull toward the eye along the view ray: the strip keeps its place on screen and wins the
    // depth test against the ground under it.
    float d = length(mv.xyz);
    mv.xyz *= 1.0 - min((0.8 + d * 0.0006) / max(d, 1.0), 0.05);
    gl_Position = projectionMatrix * mv;
    vWorld = world.xyz;
    vAcross = aRoad.z > 127.0 ? 1.0 : -1.0;
    vAlong = aAlong;
    vClass = aRoad.x;
    vWidth = aRoad.w * 0.2;
  }
`;

const fragment = /* glsl */ `
  precision highp float;
  in vec3 vWorld;
  in float vAcross;
  in float vAlong;
  flat in float vClass;
  flat in float vWidth;
  ${LIGHT_UNIFORMS}
  uniform float farMode;
  uniform highp sampler2D residentTex;
  uniform vec3 residentGrid;
  ${FOG}
  ${SHADOW}

  void main() {
    if (farMode > 0.5) {
      ivec2 cell = ivec2(floor((vec2(vWorld.x, -vWorld.z) - residentGrid.xy) / residentGrid.z));
      ivec2 size = textureSize(residentTex, 0);
      if (all(greaterThanEqual(cell, ivec2(0))) && all(lessThan(cell, size)) &&
          texelFetch(residentTex, cell, 0).r > 0.5) discard;
    }
    float c = vClass;
    float across = abs(vAcross);
    vec3 albedo;
    if (c < 4.5) albedo = vec3(0.045, 0.045, 0.048);            // motorway to tertiary: asphalt
    else if (c < 7.5 || c > 14.5 && c < 15.5) albedo = vec3(0.075, 0.068, 0.062); // local streets
    else if (c < 8.5) albedo = vec3(0.10, 0.09, 0.08);          // service
    else if (c < 9.5) albedo = vec3(0.22, 0.18, 0.14);          // pedestrian: stone paving
    else if (c < 10.5) albedo = vec3(0.20, 0.15, 0.10);         // track: earth
    else if (c < 14.5) albedo = vec3(0.26, 0.22, 0.17);         // footway, path, steps, cycleway
    else albedo = vec3(0.07, 0.06, 0.05);                       // rail: ballast
    float fw = fwidth(vAcross);
    // Markings fade out before they shrink below a pixel, so far roads do not turn white.
    float markings = 1.0 - smoothstep(0.08, 0.2, fw);
    if (c < 4.5 && vWidth > 9.0 && markings > 0.0) {
      // Kerb lines at the edges and a dashed centre line on the main roads (generated).
      float kerb = smoothstep(0.9 - fw, 0.9 + fw, across);
      albedo = mix(albedo, vec3(0.20, 0.19, 0.18), kerb * 0.7 * markings);
      float dash = step(fract(vAlong / 9.0), 0.33) * (1.0 - smoothstep(0.015, 0.015 + fw, across));
      albedo = mix(albedo, vec3(0.42, 0.40, 0.36), dash * 0.7 * markings);
    }
    if (c > 15.5) {
      float rails = 1.0 - smoothstep(0.03, 0.03 + fw * 2.0, abs(across - 0.32));
      albedo = mix(albedo, vec3(0.25, 0.25, 0.26), rails);
    }
    vec3 n = vec3(0.0, 1.0, 0.0);
    vec3 colour = albedo * (sunColor * max(sunDir.y, 0.0) * sunShadow(vWorld, n) + skyAmbient);
    // Street lights at night on the motor roads (generated).
    if (c < 8.5) colour += vec3(1.0, 0.55, 0.22) * night * 0.035 * (1.0 - across * 0.5);
    gl_FragColor = vec4(applyFog(colour, vWorld), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class RoadMaterials {
  private readonly flat: ShaderMaterial;
  private readonly bridge: ShaderMaterial;
  private readonly farFlat: ShaderMaterial;

  constructor(
    light: SharedLight,
    heightUniforms: { heightTex: { value: DataTexture }; heightGeo: { value: Vector3 } },
    resident: { residentTex: { value: DataTexture }; residentGrid: { value: Vector3 } },
  ) {
    const make = (bridge: boolean, far: boolean) =>
      new ShaderMaterial({
        vertexShader: vertex,
        fragmentShader: fragment,
        defines: bridge ? { BRIDGE: '' } : {},
        uniforms: { ...light, ...heightUniforms, ...resident, farMode: { value: far ? 1 : 0 } },
        side: DoubleSide,
      });
    this.flat = make(false, false);
    this.bridge = make(true, false);
    this.farFlat = make(false, true);
  }

  /** A ribbon mesh at its tile's south-west corner (scene metres). */
  create(ribbon: RibbonMesh, originX: number, originZ: number, kind: 'road' | 'bridge' | 'far'): Mesh {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(ribbon.position, 3));
    g.setAttribute('aRoad', new BufferAttribute(ribbon.road, 4));
    g.setAttribute('aAlong', new BufferAttribute(ribbon.along, 1));
    if (ribbon.span && ribbon.length) {
      g.setAttribute('aSpan', new BufferAttribute(ribbon.span, 4));
      g.setAttribute('aLen', new BufferAttribute(ribbon.length, 1));
    }
    g.setIndex(new BufferAttribute(ribbon.index, 1));
    const size = kind === 'far' ? 4000 : 1200;
    // Heights are applied in the shader: a generous sphere for culling.
    g.boundingSphere = new Sphere(new Vector3(size / 2, 500, -size / 2), size * 0.75 + 600);
    const material = kind === 'bridge' ? this.bridge : kind === 'far' ? this.farFlat : this.flat;
    const mesh = new Mesh(g, material);
    mesh.position.set(originX, 0, originZ);
    mesh.updateMatrix();
    mesh.matrixAutoUpdate = false;
    mesh.renderOrder = 1;
    return mesh;
  }

  dispose(): void {
    this.flat.dispose();
    this.bridge.dispose();
    this.farFlat.dispose();
  }
}
