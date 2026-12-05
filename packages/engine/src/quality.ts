/**
 * Quality tiers and the automatic governor (docs/05 section 6). The tier table itself comes from
 * the manifest (config/city.yaml quality_tiers), not from this file.
 *
 * Governor: Auto starts at Medium on desktop and Lite on phones, then watches a rolling 2-second
 * mean frame time. Under 14 ms for 6 s: one tier up. Over 22 ms for 2 s: one tier down. After a
 * change it waits 2 s before judging again. "Frame time" is the GPU time when the browser can
 * measure it, else the main-thread render time; a frame interval over 22 ms (visible stutter)
 * always counts as slow.
 */

import type { QualityTierConfig } from './manifest';

export const TIERS = ['lite', 'low', 'medium', 'high', 'ultra'] as const;
export type Tier = (typeof TIERS)[number];

export const UP_BELOW_MS = 14;
export const DOWN_ABOVE_MS = 22;
export const UP_AFTER_MS = 6000;
export const DOWN_AFTER_MS = 2000;
export const WINDOW_MS = 2000;
export const HOLD_MS = 2000;

export function initialTier(isPhone: boolean): Tier {
  return isPhone ? 'lite' : 'medium';
}

/** Coarse pointer or a small screen counts as a phone (docs/05 section 6). */
export function looksLikePhone(coarsePointer: boolean, shortSide: number): boolean {
  return coarsePointer || shortSide < 600;
}

export function stepTier(tier: Tier, by: 1 | -1): Tier {
  const i = TIERS.indexOf(tier) + by;
  return TIERS[Math.min(Math.max(i, 0), TIERS.length - 1)] ?? tier;
}

export interface TierSettings {
  streamRadiusM: number;
  l0RadiusM: number;
  pixelRatioCap: number;
  buildingBytes: number;
  /** Shadow map size in texels, or 0 for no shadows (docs/05 section 6). */
  shadowSize: number;
  /** off, sparse, normal or dense. */
  trees: string;
  traffic: boolean;
}

export function settingsFor(table: Record<Tier, QualityTierConfig>, tier: Tier): TierSettings {
  const row = table[tier];
  return {
    streamRadiusM: row.stream_km * 1000,
    l0RadiusM: row.l0_km * 1000,
    pixelRatioCap: row.dpr_cap,
    buildingBytes: row.buildings_mb * 2 ** 20,
    shadowSize: typeof row.shadows === 'number' ? row.shadows : row.shadows ? 2048 : 0,
    trees: row.trees,
    traffic: row.traffic,
  };
}

export class Governor {
  private samples: { at: number; ms: number }[] = [];
  private fastSince: number | null = null;
  private slowSince: number | null = null;
  private holdUntil: number;

  constructor(
    public tier: Tier,
    now: number,
  ) {
    this.holdUntil = now + HOLD_MS;
  }

  /** Feed one frame; returns the new tier when it changes, else null. */
  sample(frameMs: number, now: number): Tier | null {
    this.samples.push({ at: now, ms: frameMs });
    while (this.samples.length && (this.samples[0]?.at ?? now) < now - WINDOW_MS) this.samples.shift();
    if (now < this.holdUntil) return null;
    const mean = this.samples.reduce((sum, s) => sum + s.ms, 0) / this.samples.length;
    this.fastSince = mean < UP_BELOW_MS ? (this.fastSince ?? now) : null;
    this.slowSince = mean > DOWN_ABOVE_MS ? (this.slowSince ?? now) : null;
    let next: Tier | null = null;
    if (this.slowSince !== null && now - this.slowSince >= DOWN_AFTER_MS) next = stepTier(this.tier, -1);
    else if (this.fastSince !== null && now - this.fastSince >= UP_AFTER_MS) next = stepTier(this.tier, 1);
    if (next === null || next === this.tier) return null;
    this.tier = next;
    this.samples = [];
    this.fastSince = null;
    this.slowSince = null;
    this.holdUntil = now + HOLD_MS;
    return next;
  }
}

/** The frame time the governor judges: GPU time when known, else main-thread time; stutter wins. */
export function judgedFrameMs(cpuMs: number, gpuMs: number | null, intervalMs: number): number {
  const work = gpuMs ?? cpuMs;
  return intervalMs > DOWN_ABOVE_MS ? Math.max(work, intervalMs) : work;
}
