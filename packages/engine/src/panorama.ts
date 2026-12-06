/**
 * Panorama export (docs/16 section 7): the street view rendered into a cube from the eye, unrolled
 * to an equirectangular image, tone-mapped like the screen, with a watermark that says it is a
 * generated view and not a photograph. Returned as a PNG blob; the shell offers it as a download.
 */

import {
  CubeCamera,
  HalfFloatType,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  WebGLCubeRenderTarget,
  WebGLRenderTarget,
  type Vector3,
  type WebGLRenderer,
} from 'three';

const unroll = /* glsl */ `
  precision highp float;
  uniform samplerCube cube;
  in vec2 vUv;
  // The screen's tone mapping (ACES filmic, three.js), applied here because a render target
  // keeps the scene linear.
  #include <tonemapping_pars_fragment>
  vec3 toSrgb(vec3 c) {
    return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
  }
  void main() {
    float lon = (vUv.x - 0.5) * 6.2831853;
    float lat = (vUv.y - 0.5) * 3.1415927;
    // Bearing 0 (north, -z) in the middle of the image, east to the right.
    vec3 dir = vec3(sin(lon) * cos(lat), sin(lat), -cos(lon) * cos(lat));
    vec3 c = texture(cube, dir).rgb;
    gl_FragColor = vec4(toSrgb(ACESFilmicToneMapping(c)), 1.0);
  }
`;

const quadVertex = /* glsl */ `
  out vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

/** Render a panorama at `eye` and return it as a watermarked PNG. */
export async function exportPanorama(
  renderer: WebGLRenderer,
  scene: Scene,
  eye: Vector3,
  width: number,
  height: number,
  watermark: string,
  exposure: number,
): Promise<{ blob: Blob; width: number; height: number; watermark: string }> {
  const face = Math.min(2048, Math.max(256, Math.round(width / 4)));
  const cubeTarget = new WebGLCubeRenderTarget(face, { type: HalfFloatType });
  const cubeCamera = new CubeCamera(0.3, 220_000, cubeTarget);
  cubeCamera.position.copy(eye);
  cubeCamera.update(renderer, scene);

  const flat = new WebGLRenderTarget(width, height);
  const material = new ShaderMaterial({
    vertexShader: quadVertex,
    fragmentShader: unroll,
    uniforms: { cube: { value: cubeTarget.texture }, toneMappingExposure: { value: exposure } },
    toneMapped: false,
    depthTest: false,
    depthWrite: false,
  });
  const quad = new Mesh(new PlaneGeometry(2, 2), material);
  const flatScene = new Scene();
  flatScene.add(quad);
  const previous = renderer.getRenderTarget();
  renderer.setRenderTarget(flat);
  renderer.render(flatScene, new OrthographicCamera(-1, 1, 1, -1, 0, 1));
  const pixels = new Uint8Array(width * height * 4);
  renderer.readRenderTargetPixels(flat, 0, 0, width, height, pixels);
  renderer.setRenderTarget(previous);
  cubeTarget.dispose();
  flat.dispose();
  material.dispose();
  quad.geometry.dispose();

  // Rows come bottom-up from the GPU; flip them into a canvas and stamp the watermark.
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const image = ctx.createImageData(width, height);
  for (let y = 0; y < height; y++) image.data.set(pixels.subarray((height - 1 - y) * width * 4, (height - y) * width * 4), y * width * 4);
  ctx.putImageData(image, 0, 0);
  const band = Math.round(height * 0.045);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
  ctx.fillRect(0, height - band, width, band);
  ctx.fillStyle = '#ffffff';
  ctx.font = `600 ${Math.round(band * 0.5)}px system-ui, sans-serif`;
  ctx.textBaseline = 'middle';
  for (let k = 0; k < 4; k++) {
    ctx.textAlign = 'center';
    ctx.fillText(watermark, ((k + 0.5) / 4) * width, height - band / 2);
  }
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encoding failed'))), 'image/png'));
  return { blob, width, height, watermark };
}
