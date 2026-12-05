/**
 * Road ribbons on the GPU (docs/05 section 11): one mesh per tile for roads, one for bridges,
 * draped on the terrain in the vertex shader and pulled a little toward the eye so they never
 * fight the ground. Colour by class from `manifest.road_classes`: asphalt for the main classes,
 * paving for pedestrian streets, earth for tracks, ballast and rails for railway.
 */

import { BufferAttribute, BufferGeometry, DoubleSide, Mesh, ShaderMaterial, Sphere, Vector3, type DataTexture } from 'three';
import type { RibbonMesh, StructureMesh } from './roads';
import { CLOUD_SHADE, FOG, HASH, HEIGHT_SAMPLER, LIGHT_UNIFORMS, SHADOW, WET, type SharedLight } from './shaders';

/** Height of a bridge deck at a point: straight between the piece's two ends, raised by its
 * mapped level with ramps eased over \`rampM\` metres at both ends (docs/16 section 8). */
const DECK = /* glsl */ `
  uniform float rampM;
  float deckHeight(vec4 span, float along, float len, float level) {
    vec3 a = (modelMatrix * vec4(span.x, 0.0, span.y, 1.0)).xyz;
    vec3 b = (modelMatrix * vec4(span.z, 0.0, span.w, 1.0)).xyz;
    float t = clamp(along / max(len, 1.0), 0.0, 1.0);
    float ramp = smoothstep(0.0, rampM, along) * smoothstep(0.0, rampM, len - along);
    return mix(heightAt(vec2(a.x, -a.z)), heightAt(vec2(b.x, -b.z)), t) + level * 6.0 * ramp + 0.6;
  }
`;

/** Pick output (pick.ts): kind, tile and index packed into RGBA8. */
export const PICK_FRAGMENT = /* glsl */ `
  precision highp float;
  precision highp int;
  flat in float vPickIndex;
  uniform int pickKind;
  uniform int pickTile;
  void main() {
    int idx = int(vPickIndex + 0.5);
    gl_FragColor = vec4(float((pickKind << 4) | (pickTile >> 8)), float(pickTile & 255), float(idx >> 8), float(idx & 255)) / 255.0;
  }
`;

const vertex = /* glsl */ `
  precision highp float;
  in vec4 aRoad;
  in float aAlong;
  in float aPiece;
  #ifdef BRIDGE
  in vec4 aSpan;
  in float aLen;
  #endif
  #ifdef PICK
  flat out float vPickIndex;
  #endif
  ${HEIGHT_SAMPLER}
  ${DECK}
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
    world.y = max(deckHeight(aSpan, aAlong, aLen, position.y), ground + 0.35);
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
    #ifdef PICK
    vPickIndex = aPiece;
    #endif
  }
`;

const structureVertex = /* glsl */ `
  precision highp float;
  in vec4 aSpan;
  in float aAlong;
  in float aLen;
  in float aLevel;
  in float aMode;
  in float aPiece;
  #ifdef PICK
  flat out float vPickIndex;
  #endif
  ${HEIGHT_SAMPLER}
  ${DECK}
  out vec3 vWorld;
  out vec3 vNormal;
  void main() {
    vec4 world = modelMatrix * vec4(position.x, 0.0, position.z, 1.0);
    float ground = heightAt(vec2(world.x, -world.z));
    float deck = deckHeight(aSpan, aAlong, aLen, aLevel);
    world.y = (aMode > 0.5 ? ground : deck) + position.y;
    // A pier where the deck is barely off the ground folds away.
    if (aMode > 0.5 && deck - ground < 2.5) world.y = deck + position.y;
    vWorld = world.xyz;
    vNormal = normal;
    #ifdef PICK
    vPickIndex = aPiece;
    #endif
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const structureFragment = /* glsl */ `
  precision highp float;
  in vec3 vWorld;
  in vec3 vNormal;
  ${LIGHT_UNIFORMS}
  ${FOG}
  ${SHADOW}
  void main() {
    vec3 n = normalize(vNormal);
    if (!gl_FrontFacing) n = -n;
    vec3 albedo = vec3(0.30, 0.29, 0.27) * mix(1.0, 0.8, wetness);
    vec3 colour = albedo * (sunColor * max(dot(n, sunDir), 0.0) * sunShadow(vWorld, n) + mix(groundAmbient, skyAmbient, 0.5 + 0.5 * n.y));
    gl_FragColor = vec4(applyFog(colour, vWorld), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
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
  ${HASH}
  ${CLOUD_SHADE}
  ${WET}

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
    vec3 colour = albedo * (sunColor * max(sunDir.y, 0.0) * sunShadow(vWorld, n) * cloudShade(vWorld) + skyAmbient);
    // Wet roads: paved classes take puddles, earth tracks only darken (docs/16 section 1).
    colour = wetten(colour, vWorld, c > 9.5 && c < 10.5 ? 0.2 : 1.0, 1.0);
    // Street lights at night on the motor roads (generated).
    if (c < 8.5) colour += vec3(1.0, 0.55, 0.22) * night * 0.035 * (1.0 - across * 0.5);
    gl_FragColor = vec4(applyFog(colour, vWorld), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export type RoadKind = 'road' | 'bridge' | 'far' | 'structure';

export class RoadMaterials {
  private readonly flat: ShaderMaterial;
  private readonly bridge: ShaderMaterial;
  private readonly farFlat: ShaderMaterial;
  private readonly structure: ShaderMaterial;
  /** Pick variants (pick.ts): same geometry, the id as colour. */
  readonly pick: Record<'road' | 'bridge' | 'structure', ShaderMaterial>;
  readonly rampM = { value: 120 };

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
        uniforms: { ...light, ...heightUniforms, ...resident, farMode: { value: far ? 1 : 0 }, rampM: this.rampM },
        side: DoubleSide,
      });
    this.flat = make(false, false);
    this.bridge = make(true, false);
    this.farFlat = make(false, true);
    this.structure = new ShaderMaterial({
      vertexShader: structureVertex,
      fragmentShader: structureFragment,
      uniforms: { ...light, ...heightUniforms, rampM: this.rampM },
      side: DoubleSide,
    });
    const pickUniforms = () => ({ ...heightUniforms, rampM: this.rampM, pickKind: { value: 0 }, pickTile: { value: 0 } });
    this.pick = {
      road: new ShaderMaterial({ vertexShader: vertex, fragmentShader: PICK_FRAGMENT, defines: { PICK: '' }, uniforms: pickUniforms(), side: DoubleSide }),
      bridge: new ShaderMaterial({ vertexShader: vertex, fragmentShader: PICK_FRAGMENT, defines: { PICK: '', BRIDGE: '' }, uniforms: pickUniforms(), side: DoubleSide }),
      structure: new ShaderMaterial({ vertexShader: structureVertex, fragmentShader: PICK_FRAGMENT, defines: { PICK: '' }, uniforms: pickUniforms(), side: DoubleSide }),
    };
  }

  /** The bridge structure of a tile (deck sides, parapets, piers). */
  createStructure(mesh: StructureMesh, originX: number, originZ: number): Mesh {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(mesh.position, 3));
    g.setAttribute('normal', new BufferAttribute(mesh.normal, 3));
    g.setAttribute('aMode', new BufferAttribute(mesh.mode, 1));
    g.setAttribute('aSpan', new BufferAttribute(mesh.span, 4));
    g.setAttribute('aAlong', new BufferAttribute(mesh.along, 1));
    g.setAttribute('aLen', new BufferAttribute(mesh.length, 1));
    g.setAttribute('aLevel', new BufferAttribute(mesh.level, 1));
    g.setAttribute('aPiece', new BufferAttribute(mesh.piece, 1));
    g.setIndex(new BufferAttribute(mesh.index, 1));
    g.boundingSphere = new Sphere(new Vector3(600, 500, -600), 1500);
    const out = new Mesh(g, this.structure);
    out.position.set(originX, 0, originZ);
    out.updateMatrix();
    out.matrixAutoUpdate = false;
    out.userData.kind = 'structure';
    return out;
  }

  /** A ribbon mesh at its tile's south-west corner (scene metres). */
  create(ribbon: RibbonMesh, originX: number, originZ: number, kind: 'road' | 'bridge' | 'far'): Mesh {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(ribbon.position, 3));
    g.setAttribute('aRoad', new BufferAttribute(ribbon.road, 4));
    g.setAttribute('aAlong', new BufferAttribute(ribbon.along, 1));
    g.setAttribute('aPiece', new BufferAttribute(ribbon.piece, 1));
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
    mesh.userData.kind = kind;
    return mesh;
  }

  dispose(): void {
    this.flat.dispose();
    this.bridge.dispose();
    this.farFlat.dispose();
    this.structure.dispose();
    for (const m of Object.values(this.pick)) m.dispose();
  }
}
