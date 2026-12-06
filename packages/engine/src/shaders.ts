/**
 * GLSL for every scene material (three.js ShaderMaterial, GLSL ES 3.00). One set of light
 * uniforms (`sharedLight`) feeds them all, so the time of day changes every surface at once.
 *
 * Lighting units: 1 = the shaders' midday irradiance on a sunlit flat roof is about 2. Colour
 * taken from imagery (ground, roofs) is display-referred, so it is scaled by `imageryGain` to an
 * albedo. Haze is applied in each material (docs/05 section 7: no post fog). Tone mapping (ACES
 * filmic) and sRGB output come from three.js's chunks at the end of each fragment shader.
 *
 * Generated, and listed as such in About: facades, lit windows, street glow, sky, haze.
 */

import { Color, Matrix4, Vector3, Vector4, type Texture } from 'three';
import { JAIPUR_PINK, JAIPUR_PINK_STRENGTH } from './look';

/** Lighting shared by every material: one object, so a change reaches them all at once. */
export function sharedLight() {
  return {
    sunDir: { value: new Vector3(-0.45, 0.75, 0.48).normalize() },
    sunColor: { value: new Color(2.4, 2.25, 2.1) },
    skyAmbient: { value: new Color(0.42, 0.46, 0.52) },
    groundAmbient: { value: new Color(0.3, 0.26, 0.22) },
    zenith: { value: new Color(0.11, 0.26, 0.56) },
    horizon: { value: new Color(0.77, 0.69, 0.55) },
    fogColor: { value: new Color(0.77, 0.69, 0.55) },
    fogDensity: { value: 1 / 27000 },
    /** Haze thins with height: optical depth falls by e every `fogScale` metres above `fogBase`. */
    fogBase: { value: 430 },
    fogScale: { value: 900 },
    night: { value: 0 },
    stars: { value: 0 },
    /** Seconds, for generated motion (ripples, traffic, trains, kites). Frozen under reduced motion. */
    time: { value: 0 },
    litHome: { value: 0 },
    litWork: { value: 0 },
    imageryGain: { value: 0.36 },
    l0Radius: { value: 1500 },
    floorHeight: { value: 3.2 },
    pinkColor: { value: new Color(JAIPUR_PINK).convertSRGBToLinear() },
    pinkStrength: { value: JAIPUR_PINK_STRENGTH },
    diwali: { value: 0 },
    /** Mapped bazaars for the Diwali string lights: x, z, radius, on (atmosphere.ts). */
    bazaars: { value: Array.from({ length: 16 }, () => new Vector4()) },
    bazaarCount: { value: 0 },
    // Near-field shadows (docs/05 section 9): off until the High tier turns them on.
    shadowOn: { value: 0 },
    shadowMap: { value: null as Texture | null },
    shadowMatrix: { value: new Matrix4() },
    shadowTexel: { value: 1 / 2048 },
    /** Weather (docs/16 section 1): how dark shadows are (1 sharp, 0 none under thick cloud). */
    shadowStrength: { value: 1 },
    /** 0 dry to 1 soaked: darker, glossier ground, roads and roofs; puddles on flat paving. */
    wetness: { value: 0 },
    /** Rain falling now (0 to 1): ripples, streaks. */
    rain: { value: 0 },
    /** Cloud cover in the sky (0 to 1) and moving cloud shadows on the ground (0 to 1). */
    clouds: { value: 0.08 },
    cloudShadow: { value: 0 },
    /** Puddles start where paving x flatness x noise passes this (config/realism.yaml). */
    puddleThreshold: { value: 0.55 },
    wetAlbedo: { value: 0.7 },
    /** 0 under reduced motion: no ripples. */
    motion: { value: 1 },
    /** 1 at High and Ultra (0.3 at street level): wet paving smears street lights at night. */
    smear: { value: 0 },
    /** Depth bias in the map's 0-1 depth units (about half a metre, set per update). */
    shadowBias: { value: 0.0001 },
  };
}

export type SharedLight = ReturnType<typeof sharedLight>;

/** Uniform declarations for the shared light (fragment and vertex stages that need them). */
export const LIGHT_UNIFORMS = /* glsl */ `
  uniform vec3 sunDir;
  uniform vec3 sunColor;
  uniform vec3 skyAmbient;
  uniform vec3 groundAmbient;
  uniform vec3 zenith;
  uniform vec3 horizon;
  uniform vec3 fogColor;
  uniform float fogDensity;
  uniform float fogBase;
  uniform float fogScale;
  uniform float night;
  uniform float time;
  uniform float imageryGain;
  uniform float wetness;
  uniform float rain;
  uniform float clouds;
  uniform float cloudShadow;
  uniform float puddleThreshold;
  uniform float wetAlbedo;
  uniform float motion;
  uniform float smear;
`;

/** Height haze, integrated along the view ray, with a warm glow toward the sun. */
export const FOG = /* glsl */ `
  vec3 applyFog(vec3 colour, vec3 world) {
    vec3 ray = world - cameraPosition;
    float dist = length(ray);
    float h0 = max((cameraPosition.y - fogBase) / fogScale, 0.0);
    float h1 = max((world.y - fogBase) / fogScale, 0.0);
    float dh = h1 - h0;
    float density = abs(dh) > 1e-3 ? (exp(-h0) - exp(-h1)) / dh : exp(-h0);
    float amount = 1.0 - exp(-dist * fogDensity * density);
    vec3 dir = ray / max(dist, 1e-3);
    float glow = pow(max(dot(dir, sunDir), 0.0), 6.0) * (1.0 - night);
    vec3 haze = fogColor + sunColor * 0.12 * glow;
    return mix(colour, haze, amount);
  }
`;

/** Small integer hashes for generated variety (stable per building, floor and bay), and value
 * noise built on them. */
export const HASH = /* glsl */ `
  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  float hash13(vec3 p3) {
    p3 = fract(p3 * 0.1031);
    p3 += dot(p3, p3.zyx + 31.32);
    return fract((p3.x + p3.y) * p3.z);
  }
  float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash12(i);
    float b = hash12(i + vec2(1.0, 0.0));
    float c = hash12(i + vec2(0.0, 1.0));
    float d = hash12(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }
`;

/** Moving cloud shadows on clear and haze days (docs/16 section 2): a slow noise mask on the sun.
 * Needs HASH and LIGHT_UNIFORMS. */
export const CLOUD_SHADE = /* glsl */ `
  float cloudShade(vec3 world) {
    if (cloudShadow < 0.01) return 1.0;
    vec2 p = world.xz / 1400.0 + vec2(time * 0.004, time * 0.0025) * motion;
    float n = valueNoise(p) * 0.65 + valueNoise(p * 2.7) * 0.35;
    return 1.0 - cloudShadow * 0.5 * smoothstep(0.52, 0.72, n);
  }
`;

/**
 * Wet surfaces (docs/16 section 1): darker albedo, a sky-coloured sheen by the Fresnel term, and
 * puddles where paving x flatness x noise passes a threshold that falls as wetness rises; ripple
 * rings while it rains (none under reduced motion); at night a warm smear of street light.
 * Needs HASH and LIGHT_UNIFORMS. `paved` 0 to 1, `flatness` 0 to 1.
 */
export const WET = /* glsl */ `
  float ripples(vec2 p) {
    vec2 cell = floor(p / 1.3);
    float rings = 0.0;
    for (int j = 0; j < 2; j++) {
      vec2 c = cell + vec2(float(j), 0.0);
      float h = hash12(c);
      vec2 centre = (c + vec2(h, fract(h * 7.3))) * 1.3;
      float t = fract(time * 0.9 + h);
      float d = distance(p, centre);
      rings += (1.0 - smoothstep(0.0, 0.05, abs(d - t * 0.6))) * (1.0 - t);
    }
    return rings;
  }
  vec3 wetten(vec3 lit, vec3 world, float paved, float flatness) {
    if (wetness < 0.002) return lit;
    vec3 v = normalize(cameraPosition - world);
    float fresnel = 0.03 + 0.97 * pow(1.0 - max(v.y, 0.0), 5.0);
    float n = valueNoise(world.xz * 0.28) * 0.6 + valueNoise(world.xz * 0.07) * 0.4;
    float pool = smoothstep(0.0, 0.08, n * paved * flatness - (1.0 - puddleThreshold * wetness));
    vec3 colour = lit * mix(1.0, wetAlbedo, wetness) * mix(1.0, 0.55, pool);
    vec3 sky = mix(horizon, zenith, 0.35) * 0.85 + vec3(1.0, 0.55, 0.22) * night * 0.05;
    float gloss = wetness * mix(0.35 * paved + 0.1, 1.0, pool);
    colour = mix(colour, sky, clamp(gloss * fresnel, 0.0, 0.9));
    colour += sky * pool * rain * motion * ripples(world.xz) * 0.35;
    // At night, lights smear across wet paving toward the eye (generated, High and Ultra).
    if (smear > 0.01 && night > 0.05) {
      vec2 fwd = normalize(world.xz - cameraPosition.xz + vec2(1e-4));
      vec2 rgt = vec2(-fwd.y, fwd.x);
      vec2 q = vec2(dot(world.xz, rgt) * 0.22, dot(world.xz, fwd) * 0.018);
      float streak = smoothstep(0.58, 0.92, valueNoise(q)) * (0.5 + 0.5 * valueNoise(q * 3.1));
      colour += vec3(1.0, 0.58, 0.26) * night * wetness * (0.3 * paved + pool) * streak * 0.55 * fresnel * 4.0 * smear;
    }
    return colour;
  }
`;

/** Terrain height in the vertex shader from the shared height texture (bilinear between pixel
 * centres, like heightfield.ts). Every draped thing uses this, so it follows the 20 m tiles as
 * they arrive. */
export const HEIGHT_SAMPLER = /* glsl */ `
  uniform highp sampler2D heightTex;
  uniform vec3 heightGeo; // west edge gx, north edge gy, pixel size
  float texH(ivec2 p) {
    ivec2 size = textureSize(heightTex, 0);
    return texelFetch(heightTex, clamp(p, ivec2(0), size - 1), 0).r;
  }
  float heightAt(vec2 g) {
    vec2 pc = vec2((g.x - heightGeo.x) / heightGeo.z - 0.5, (heightGeo.y - g.y) / heightGeo.z - 0.5);
    vec2 f = floor(pc);
    vec2 t = pc - f;
    ivec2 i = ivec2(f);
    float a = mix(texH(i), texH(i + ivec2(1, 0)), t.x);
    float b = mix(texH(i + ivec2(0, 1)), texH(i + ivec2(1, 1)), t.x);
    return mix(a, b, t.y);
  }
`;

/** Sun shadow lookup (docs/05 section 9), PCF over 3 x 3 texels; 1 = lit. */
export const SHADOW = /* glsl */ `
  uniform float shadowOn;
  uniform sampler2D shadowMap;
  uniform mat4 shadowMatrix;
  uniform float shadowTexel;
  uniform float shadowBias;
  uniform float shadowStrength;
  float unpackDepth(vec4 c) {
    return dot(c, vec4(1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0));
  }
  float sunShadow(vec3 world, vec3 n) {
    if (shadowOn < 0.5) return 1.0;
    vec4 p = shadowMatrix * vec4(world + n * 0.6, 1.0);
    vec3 s = p.xyz / p.w * 0.5 + 0.5;
    if (any(lessThan(s, vec3(0.0))) || any(greaterThan(s, vec3(1.0)))) return 1.0;
    float lit = 0.0;
    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        float d = unpackDepth(texture(shadowMap, s.xy + vec2(x, y) * shadowTexel));
        lit += s.z - shadowBias > d ? 0.0 : 1.0;
      }
    }
    // Fade out toward the edge of the shadow box so its border never shows.
    vec2 e = min(s.xy, 1.0 - s.xy);
    float edge = smoothstep(0.0, 0.08, min(e.x, e.y));
    return mix(1.0, lit / 9.0, edge * shadowStrength);
  }
`;

const OUTPUT = /* glsl */ `
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
`;

// ---- buildings ----

export const buildingVertex = /* glsl */ `
  precision highp float;
  precision highp int;
  in vec2 aN;
  in float aU;
  in float aB;
  uniform highp sampler2D dataTex;
  uniform int dataWidth;
  uniform float skirtM;
  uniform float tileId;
  uniform vec2 highlight;
  flat out float vHi;
  out vec3 vWorld;
  out vec3 vNormal;
  out vec2 vFacade;
  flat out vec4 vRoof;
  flat out vec4 vInfo;

  void main() {
    int b = int(aB + 0.5);
    int texel = 2 * b;
    vec4 d0 = texelFetch(dataTex, ivec2(texel % dataWidth, texel / dataWidth), 0);
    vec4 d1 = texelFetch(dataTex, ivec2((texel + 1) % dataWidth, (texel + 1) / dataWidth), 0);
    float height = (d1.r * 255.0 + d1.g * 255.0 * 256.0) / 10.0;
    bool roof = abs(aN.x) + abs(aN.y) < 0.5;
    // The top edge of each wall carries the high bit of aU (mesh.ts).
    float top = aU >= 32767.5 ? 1.0 : 0.0;
    vFacade = vec2((aU - top * 32768.0) / 10.0, top > 0.5 ? height : -skirtM);
    vNormal = roof ? vec3(0.0, 1.0, 0.0) : normalize(vec3(aN.x, 0.0, aN.y));
    vRoof = vec4(pow(d0.rgb, vec3(2.2)), floor(d0.a * 255.0 + 0.5));
    vInfo = vec4(height, d1.b, floor(d1.a * 255.0 + 0.5), roof ? 1.0 : 0.0);
    vHi = abs(tileId - highlight.x) < 0.5 && abs(aB - highlight.y) < 0.5 ? 1.0 : 0.0;
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

export const buildingFragment = /* glsl */ `
  precision highp float;
  precision highp int;
  in vec3 vWorld;
  in vec3 vNormal;
  in vec2 vFacade;
  flat in vec4 vRoof;
  flat in vec4 vInfo;
  flat in float vHi;
  ${LIGHT_UNIFORMS}
  uniform float farMode;
  uniform highp sampler2D residentTex;
  uniform vec3 residentGrid; // west edge, south edge, tile size (grid metres)
  uniform float litHome;
  uniform float litWork;
  uniform float l0Radius;
  uniform float floorHeight;
  uniform vec3 pinkColor;
  uniform float pinkStrength;
  uniform float diwali;
  uniform vec4 bazaars[16];
  uniform int bazaarCount;
  ${FOG}
  ${HASH}
  ${SHADOW}
  ${CLOUD_SHADE}
  ${WET}

  // Jaipur wall colours (generated): lime plaster, sandstone, ochre, terracotta, whitewash, concrete.
  vec3 wallColour(float seed, float cls) {
    float k = fract(seed * 13.37);
    vec3 c;
    if (k < 0.22) c = vec3(0.62, 0.52, 0.38);       // sandstone
    else if (k < 0.40) c = vec3(0.70, 0.64, 0.54);  // lime plaster, cream
    else if (k < 0.54) c = vec3(0.62, 0.42, 0.24);  // ochre
    else if (k < 0.66) c = vec3(0.62, 0.40, 0.32);  // terracotta wash
    else if (k < 0.82) c = vec3(0.74, 0.72, 0.68);  // whitewash
    else c = vec3(0.50, 0.49, 0.47);                // concrete
    if (cls > 2.5 && cls < 3.5) c = mix(c, vec3(0.48, 0.48, 0.47), 0.6);  // industrial: greyer
    if (cls > 5.5) c = mix(c, vec3(0.66, 0.46, 0.32), 0.5);               // heritage: ochre-pink
    return c * 0.78;
  }

  // Anti-aliased box in a unit cell: 1 inside [lo, hi].
  float cellBox(vec2 f, vec2 lo, vec2 hi, vec2 fw) {
    vec2 a = smoothstep(lo - fw, lo + fw, f) * (1.0 - smoothstep(hi - fw, hi + fw, f));
    return a.x * a.y;
  }

  void main() {
    if (farMode > 0.5) {
      ivec2 cell = ivec2(floor((vec2(vWorld.x, -vWorld.z) - residentGrid.xy) / residentGrid.z));
      ivec2 size = textureSize(residentTex, 0);
      if (all(greaterThanEqual(cell, ivec2(0))) && all(lessThan(cell, size)) &&
          texelFetch(residentTex, cell, 0).r > 0.5) discard;
    }
    float dist = distance(vWorld, cameraPosition);
    vec3 n = normalize(vNormal);
    float height = vInfo.x;
    float seed = vInfo.y;
    float cls = vInfo.z;
    bool roof = vInfo.w > 0.5;
    bool walled = mod(floor(vRoof.a / 32.0), 2.0) > 0.5;
    vec3 albedo;
    vec3 emit = vec3(0.0);
    if (roof) {
      vec3 c = vRoof.rgb;
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      albedo = mix(vec3(l), c, 0.85) * imageryGain * 1.1;
    } else {
      vec3 base = mix(wallColour(seed, cls), vRoof.rgb * 1.3, 0.15);
      if (walled) base = mix(base, pinkColor * 0.8, pinkStrength);
      // Floors every floorHeight, bays of 2.8 to 3.6 m (docs/05 section 8).
      float bay = 2.8 + 0.8 * fract(seed * 7.13);
      vec2 cell = vec2(vFacade.x / bay, vFacade.y / floorHeight);
      vec2 fw = fwidth(cell);
      float detail = farMode > 0.5 ? 0.0 :
        (1.0 - smoothstep(0.18, 0.42, max(fw.x, fw.y))) * (1.0 - smoothstep(l0Radius * 0.75, l0Radius, dist));
      vec2 f = fract(cell);
      vec2 id = floor(cell);
      float floors = max(1.0, floor(height / floorHeight + 0.3));
      float parapet = step(height - 0.9, vFacade.y);
      bool commercial = cls > 1.5 && cls < 2.5;
      bool industrial = cls > 2.5 && cls < 3.5;
      bool tall = cls > 3.5 && cls < 5.5;   // civic, religious: taller bays
      bool heritage = cls > 5.5 || walled;
      float win;
      if (commercial) win = cellBox(f, vec2(0.0, 0.30), vec2(1.0, 0.86), fw);            // ribbon glazing
      else if (industrial) win = cellBox(f, vec2(0.15, 0.62), vec2(0.85, 0.82), fw) * 0.6; // high slits
      else if (heritage) {
        // Arched openings: a box with a round head, and a white trim line per floor.
        vec2 q = f - vec2(0.5, 0.52);
        float arch = 1.0 - smoothstep(0.17 - fw.x, 0.17 + fw.x, length(q * vec2(1.0, 1.6)));
        win = max(cellBox(f, vec2(0.33, 0.18), vec2(0.67, 0.52), fw), arch * step(0.52, f.y));
      } else if (tall) win = cellBox(f, vec2(0.30, 0.15), vec2(0.70, 0.90), fw);
      else win = cellBox(f, vec2(0.24, 0.28), vec2(0.76, 0.80), fw);                   // punched
      float storeys = tall ? floor(floors / 2.0) * 2.0 : floors;
      float inside = step(0.0, vFacade.y) * (1.0 - parapet) * step(id.y + 0.5, storeys);
      win *= inside;
      // Ground floor of homes and shops: a shutter band, never glass.
      if (!heritage && !tall && id.y < 0.5 && height > floorHeight * 1.5) win *= commercial ? 0.6 : 0.0;
      float sill = cellBox(f, vec2(0.2, 0.2), vec2(0.8, 0.26), fw) * inside;
      float trim = heritage ? cellBox(f, vec2(0.0, 0.94), vec2(1.0, 1.0), fw) * inside : 0.0;
      vec3 glass = mix(vec3(0.03, 0.035, 0.04), horizon * 0.25, 0.5);
      vec3 pattern = mix(base, glass, win);
      pattern = mix(pattern, base * 1.25, sill * (1.0 - win));
      pattern = mix(pattern, vec3(0.72, 0.70, 0.66), trim);
      pattern = mix(pattern, base * 1.15, parapet);
      vec3 average = mix(base, glass, 0.2);
      albedo = mix(average, pattern, detail);
      // Night: a window is lit when hash(seed, floor, bay) < the lit share (docs/05 section 8).
      float share = (commercial || industrial || tall) ? litWork : litHome;
      if (walled) share = min(0.95, share * (1.0 + diwali * 0.8));
      // Diwali: frontages near the mapped bazaars light up (generated).
      float festive = 0.0;
      if (diwali > 0.5) {
        for (int i = 0; i < 16; i++) {
          if (i >= bazaarCount) break;
          vec4 b = bazaars[i];
          festive = max(festive, 1.0 - smoothstep(b.z * 0.6, b.z, distance(vWorld.xz, b.xy)));
        }
        share = min(0.95, share + 0.45 * festive);
      }
      float h = hash13(vec3(id, seed * 255.0 + floor(vFacade.x / 97.0)));
      float lit = step(h, share);
      vec3 lamp = hash12(id + seed * 31.0) < 0.8 ? vec3(1.0, 0.62, 0.30) : vec3(0.75, 0.85, 1.0);
      vec3 near = win * lit * lamp;
      // Beyond the facade radius: a faint, warm average, varied per building so blocks do not glow evenly.
      vec3 far = vec3(1.0, 0.62, 0.32) * share * 0.07 * (0.3 + 1.4 * fract(seed * 5.31)) * step(0.0, vFacade.y) * (1.0 - parapet);
      emit = mix(far * 1.4, near * 0.9, detail);
      if (festive > 0.0) {
        // Strings of bulbs along the parapet and every floor line, 0.7 m apart.
        float row = min(abs(vFacade.y - (height - 0.45)), abs(fract(cell.y) - 0.04) * floorHeight);
        vec2 q = vec2((fract(vFacade.x / 0.7) - 0.5) * 0.7, row);
        float bulb = (1.0 - smoothstep(0.07, 0.13, length(q))) * step(0.0, vFacade.y);
        float k = hash12(vec2(floor(vFacade.x / 0.7), floor(vFacade.y)) + seed * 17.0);
        vec3 tint = k < 0.4 ? vec3(1.0, 0.62, 0.1) : k < 0.7 ? vec3(1.0, 0.3, 0.45) : vec3(1.0, 0.85, 0.6);
        emit += tint * night * festive * (bulb * detail * 3.0 + (1.0 - detail) * 0.12);
      }
      // Wall ambient occlusion: the bottom 3 m darken toward the street (docs/05 section 9).
      albedo *= mix(0.55, 1.0, smoothstep(0.0, 3.0, vFacade.y));
    }
    float shade = sunShadow(vWorld, n) * cloudShade(vWorld);
    float ndl = max(dot(n, sunDir), 0.0);
    vec3 ambient = mix(groundAmbient, skyAmbient, 0.5 + 0.5 * n.y);
    vec3 colour = albedo * (sunColor * ndl * shade + ambient);
    // Rain darkens roofs (flat, no puddles drawn) and, less, the walls.
    colour = roof ? wetten(colour, vWorld, 0.3, 0.0) : colour * mix(1.0, 0.85, wetness);
    colour += emit;
    // The selected or hovered building (docs/16 section 3.4): marigold, readable day and night.
    colour = mix(colour, vec3(0.94, 0.55, 0.06) * (0.6 + 0.6 * max(dot(n, sunDir), 0.0)) + vec3(0.25, 0.12, 0.0), vHi * 0.75);
    gl_FragColor = vec4(applyFog(colour, vWorld), 1.0);
    ${OUTPUT}
  }
`;

// ---- ground ----

export const groundVertex = /* glsl */ `
  precision highp float;
  precision highp int;
  in float aSkirt;
  uniform float skirtDepth;
  uniform float sink;
  ${HEIGHT_SAMPLER}
  out vec2 vGrid;
  out vec3 vNormal;
  out vec3 vWorld;

  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vec2 g = vec2(world.x, -world.z);
    float e = heightGeo.z;
    float h = heightAt(g);
    float dx = heightAt(g + vec2(e, 0.0)) - heightAt(g - vec2(e, 0.0));
    float dn = heightAt(g + vec2(0.0, e)) - heightAt(g - vec2(0.0, e));
    // Scene z points south, so the slope along z is minus the slope toward north.
    vNormal = normalize(vec3(-dx / (2.0 * e), 1.0, dn / (2.0 * e)));
    world.y = h - aSkirt * skirtDepth - sink;
    vGrid = g;
    vWorld = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

export const groundFragment = /* glsl */ `
  precision highp float;
  in vec2 vGrid;
  in vec3 vNormal;
  in vec3 vWorld;
  ${LIGHT_UNIFORMS}
  uniform sampler2D satTex;
  uniform vec4 satRect; // west edge gx, north edge gy, width, height (metres)
  uniform sampler2D aoTex;
  uniform vec4 aoRect;
  uniform float aoOn;
  uniform sampler2D maskTex;
  uniform vec4 maskRect;
  uniform float maskOn;
  ${FOG}
  ${HASH}
  ${SHADOW}
  ${CLOUD_SHADE}
  ${WET}

  vec2 rectUv(vec4 r) {
    return vec2((vGrid.x - r.x) / r.z, (r.y - vGrid.y) / r.w);
  }

  void main() {
    vec3 albedo = texture(satTex, rectUv(satRect)).rgb * imageryGain;
    float dist = distance(vWorld, cameraPosition);
    // Soft generated detail near the camera so 10 m pixels do not read as blocks.
    if (dist < 1500.0) {
      float grain = hash12(floor(vGrid * 0.5)) * 0.5 + hash12(floor(vGrid * 0.125)) * 0.5;
      albedo *= mix(1.0, 0.92 + 0.16 * grain, 1.0 - dist / 1500.0);
    }
    float ao = aoOn > 0.5 ? texture(aoTex, rectUv(aoRect)).r : 1.0;
    vec3 mask = maskOn > 0.5 ? texture(maskTex, rectUv(maskRect)).rgb : vec3(0.0);
    vec3 n = normalize(vNormal);
    float shade = sunShadow(vWorld, n) * cloudShade(vWorld);
    vec3 light = sunColor * max(dot(n, sunDir), 0.0) * shade + skyAmbient * (0.55 + 0.45 * n.y);
    vec3 colour = albedo * light * mix(1.0, ao, 0.85);
    colour = wetten(colour, vWorld, mask.b, smoothstep(0.985, 0.998, n.y));
    // Night: paved surfaces darken a little more, and streets glow sodium-warm (generated).
    float paved = mask.b * mask.b;
    colour *= 1.0 - 0.25 * paved * night;
    colour += vec3(1.0, 0.50, 0.18) * paved * night * 0.03;
    gl_FragColor = vec4(applyFog(colour, vWorld), 1.0);
    ${OUTPUT}
  }
`;

// ---- sky ----

export const skyVertex = /* glsl */ `
  precision highp float;
  out vec3 vDir;
  void main() {
    vDir = position;
    vec4 world = modelMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * viewMatrix * world;
    gl_Position.z = 0.0; // reversed depth: the far plane
  }
`;

export const skyFragment = /* glsl */ `
  precision highp float;
  in vec3 vDir;
  ${LIGHT_UNIFORMS}
  ${HASH}
  void main() {
    vec3 d = normalize(vDir);
    float up = max(d.y, 0.0);
    vec3 sky = mix(horizon, zenith, pow(up, 0.45));
    // Haze band at the horizon, and the ground haze below it.
    sky = mix(sky, fogColor, exp(-up * 14.0) * 0.85);
    if (d.y < 0.0) sky = fogColor * (1.0 + d.y * 0.4);
    float mu = max(dot(d, sunDir), 0.0);
    float day = 1.0 - night;
    sky += sunColor * (0.06 * pow(mu, 8.0) + 0.22 * pow(mu, 64.0)) * day;
    // The sun's disc, a little larger than life so it reads on screen, hidden by thick cloud.
    sky += sunColor * 6.0 * smoothstep(0.99955, 0.99975, mu) * step(-0.02, sunDir.y) * (1.0 - smoothstep(0.4, 0.8, clouds));
    // A cloud layer: noise on a plane above the city, drifting with time (generated).
    if (d.y > 0.0 && clouds > 0.01) {
      vec2 p = d.xz / (d.y + 0.08) * 1.6 + vec2(time * 0.006, time * 0.003) * motion;
      float n = valueNoise(p) * 0.55 + valueNoise(p * 2.3) * 0.3 + valueNoise(p * 5.1) * 0.15;
      float cover = smoothstep(1.0 - clouds, 1.0 - clouds + 0.25, n) * smoothstep(0.0, 0.12, d.y);
      vec3 cloud = mix(skyAmbient * 0.9, sunColor * 0.35 + skyAmbient * 0.6, 0.5 + 0.5 * mu) * (1.0 - night * 0.7);
      sky = mix(sky, cloud, cover * 0.9);
    }
    gl_FragColor = vec4(sky, 1.0);
    ${OUTPUT}
  }
`;

export const starsVertex = /* glsl */ `
  precision highp float;
  in float aBright;
  uniform float stars;
  uniform float clouds;
  out float vAlpha;
  void main() {
    vAlpha = stars * aBright * (1.0 - smoothstep(0.3, 0.7, clouds));
    vec4 world = modelMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * viewMatrix * world;
    gl_Position.z = 0.0;
    gl_PointSize = 1.0 + 1.5 * aBright;
  }
`;

export const starsFragment = /* glsl */ `
  precision highp float;
  in float vAlpha;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float a = vAlpha * (1.0 - smoothstep(0.2, 0.5, length(c)));
    gl_FragColor = vec4(vec3(0.9, 0.93, 1.0) * a, a);
    ${OUTPUT}
  }
`;
