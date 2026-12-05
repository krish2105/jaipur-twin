import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DATE_PRESETS, LAYER_IDS, QUALITY_TIERS, THREE_REVISION } from './index';

const pkg = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
) as { dependencies: Record<string, string>; devDependencies: Record<string, string> };

describe('three.js pin', () => {
  it('is an exact version, not a range', () => {
    expect(pkg.dependencies.three).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('matches the three.js release that is actually installed', () => {
    expect(pkg.dependencies.three).toBe(`0.${THREE_REVISION}.0`);
  });

  it('uses type definitions for the same release', () => {
    expect(pkg.devDependencies['@types/three']).toBe(pkg.dependencies.three);
  });
});

describe('engine API constants', () => {
  it('lists the five layer toggles from the rendering spec', () => {
    expect([...LAYER_IDS]).toEqual(['labels', 'wards', 'walledCity', 'metro', 'region']);
  });

  it('lists Auto plus the five quality tiers', () => {
    expect([...QUALITY_TIERS]).toEqual(['auto', 'lite', 'low', 'medium', 'high', 'ultra']);
  });

  it('lists the three date presets', () => {
    expect([...DATE_PRESETS]).toEqual(['normal', 'sankranti', 'diwali']);
  });
});
