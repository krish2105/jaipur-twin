/**
 * GLSL for buildings and ground (three.js ShaderMaterial, compiled as GLSL ES 3.00). Phase 3: flat-shaded buildings
 * with the satellite roof colour, ground from imagery times ambient occlusion with a light
 * hillshade, and distance haze. The facade shader, sun and sky arrive in Phase 4.
 */

import { Color, Vector3 } from 'three';

/** Lighting shared by every material: one object, so a change reaches them all at once. */
export function sharedLight() {
  return {
    sunDir: { value: new Vector3(-0.45, 0.75, 0.48).normalize() },
    sunColor: { value: new Color(1.0, 0.93, 0.82).multiplyScalar(1.1) },
    skyAmbient: { value: new Color(0.42, 0.46, 0.52) },
    groundAmbient: { value: new Color(0.3, 0.26, 0.22) },
    fogColor: { value: new Color('#d8cbb8') },
    fogDensity: { value: 1 / 42000 },
  };
}

export type SharedLight = ReturnType<typeof sharedLight>;

const fogFragment = /* glsl */ `
  float fogAmount(float dist) {
    float d = dist * fogDensity;
    return 1.0 - exp(-d * d);
  }
`;

export const buildingVertex = /* glsl */ `
  precision highp float;
  precision highp int;
  in vec2 aN;
  in float aU;
  in float aB;
  uniform highp sampler2D dataTex;
  uniform int dataWidth;
  uniform vec3 sunDir;
  uniform vec3 sunColor;
  uniform vec3 skyAmbient;
  uniform vec3 groundAmbient;
  out vec3 vColor;
  out float vFogDist;
  out vec2 vGround;

  void main() {
    int b = int(aB + 0.5);
    int texel = 2 * b;
    vec4 d0 = texelFetch(dataTex, ivec2(texel % dataWidth, texel / dataWidth), 0);
    bool roof = abs(aN.x) + abs(aN.y) < 0.5;
    vec3 n = roof ? vec3(0.0, 1.0, 0.0) : normalize(vec3(aN.x, 0.0, aN.y));
    vec3 roofColour = pow(d0.rgb, vec3(2.2));
    // Walls: a plain tint drawn from the roof colour toward a sandstone plaster (generated).
    vec3 wall = mix(roofColour, vec3(0.52, 0.42, 0.33), 0.62);
    vec3 albedo = roof ? roofColour : wall;
    float diffuse = max(dot(n, sunDir), 0.0);
    vec3 ambient = mix(groundAmbient, skyAmbient, 0.5 + 0.5 * n.y);
    vColor = albedo * (sunColor * diffuse + ambient);
    vec4 world = modelMatrix * vec4(position, 1.0);
    vGround = vec2(world.x, -world.z);
    vec4 mv = viewMatrix * world;
    vFogDist = -mv.z;
    gl_Position = projectionMatrix * mv;
  }
`;

export const buildingFragment = /* glsl */ `
  precision highp float;
  precision highp int;
  in vec3 vColor;
  in float vFogDist;
  in vec2 vGround;
  uniform vec3 fogColor;
  uniform float fogDensity;
  uniform float farMode;
  uniform highp sampler2D residentTex;
  uniform vec3 residentGrid; // west edge, south edge, tile size (grid metres)
  ${fogFragment}

  void main() {
    if (farMode > 0.5) {
      ivec2 cell = ivec2(floor((vGround - residentGrid.xy) / residentGrid.z));
      ivec2 size = textureSize(residentTex, 0);
      if (all(greaterThanEqual(cell, ivec2(0))) && all(lessThan(cell, size)) &&
          texelFetch(residentTex, cell, 0).r > 0.5) discard;
    }
    gl_FragColor = vec4(mix(vColor, fogColor, fogAmount(vFogDist)), 1.0);
    #include <colorspace_fragment>
  }
`;

export const groundVertex = /* glsl */ `
  precision highp float;
  precision highp int;
  in float aSkirt;
  uniform highp sampler2D heightTex;
  uniform vec3 heightGeo; // west edge gx, north edge gy, pixel size
  uniform float skirtDepth;
  uniform float sink;
  out vec2 vGrid;
  out vec3 vNormal;
  out float vFogDist;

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
    vec4 mv = viewMatrix * world;
    vFogDist = -mv.z;
    gl_Position = projectionMatrix * mv;
  }
`;

export const groundFragment = /* glsl */ `
  precision highp float;
  in vec2 vGrid;
  in vec3 vNormal;
  in float vFogDist;
  uniform sampler2D satTex;
  uniform sampler2D aoTex;
  uniform vec4 satRect; // west edge gx, north edge gy, width, height (metres)
  uniform float aoOn;
  uniform vec3 sunDir;
  uniform vec3 fogColor;
  uniform float fogDensity;
  ${fogFragment}

  void main() {
    vec2 uv = vec2((vGrid.x - satRect.x) / satRect.z, (satRect.y - vGrid.y) / satRect.w);
    vec3 colour = texture(satTex, uv).rgb;
    float ao = aoOn > 0.5 ? texture(aoTex, uv).r : 1.0;
    // The imagery already holds the day's light; a soft hillshade keeps the ridges readable.
    float shade = 0.72 + 0.42 * max(dot(normalize(vNormal), sunDir), 0.0);
    colour *= shade * mix(1.0, ao, 0.85);
    gl_FragColor = vec4(mix(colour, fogColor, fogAmount(vFogDist)), 1.0);
    #include <colorspace_fragment>
  }
`;
