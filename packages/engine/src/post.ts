/**
 * Night bloom (docs/05 sections 6 and 8, L-04): at High and Ultra, after dark, the scene is drawn
 * into a half-float target so lit windows, street glow and head lights can bloom; tone mapping
 * and sRGB output then happen once, in the output pass. By day, and on the lower tiers, the
 * scene goes straight to the screen. Generated light, listed in About.
 */

import { HalfFloatType, Vector2, type PerspectiveCamera, type Scene, type WebGLRenderer } from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

/** Bloom turns on below this night factor (0 day, 1 night). */
export const BLOOM_FROM_NIGHT = 0.35;

export class NightBloom {
  private composer: EffectComposer | null = null;
  private bloom: UnrealBloomPass | null = null;

  constructor(
    private readonly renderer: WebGLRenderer,
    private readonly scene: Scene,
    private readonly camera: PerspectiveCamera,
  ) {}

  private ensure(): EffectComposer {
    if (this.composer) return this.composer;
    const size = this.renderer.getDrawingBufferSize(new Vector2());
    const composer = new EffectComposer(this.renderer);
    composer.renderTarget1.texture.type = HalfFloatType;
    composer.renderTarget2.texture.type = HalfFloatType;
    composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new Vector2(size.x, size.y), 0.55, 0.45, 0.85);
    composer.addPass(this.bloom);
    composer.addPass(new OutputPass());
    composer.setPixelRatio(1);
    composer.setSize(size.x, size.y);
    this.composer = composer;
    return composer;
  }

  /** Keep the targets at the drawing-buffer size. */
  resize(): void {
    if (!this.composer) return;
    const size = this.renderer.getDrawingBufferSize(new Vector2());
    this.composer.setSize(size.x, size.y);
  }

  /** Draw the frame with bloom; `strength` follows the night factor. */
  render(night: number): void {
    const composer = this.ensure();
    if (this.bloom) this.bloom.strength = 0.55 * Math.min(1, (night - BLOOM_FROM_NIGHT) / (1 - BLOOM_FROM_NIGHT) + 0.3);
    composer.render();
  }

  dispose(): void {
    this.composer?.dispose();
    this.bloom?.dispose();
  }
}
