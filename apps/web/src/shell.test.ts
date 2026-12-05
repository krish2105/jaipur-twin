import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { JAIPUR_PINK } from '@jaipur-twin/engine';
import { describe, expect, it } from 'vitest';
import { clock, formatLink, parseLink } from './format';
import en from './messages/en.json';
import hi from './messages/hi.json';

describe('deep link with time and layers (N-09)', () => {
  it('round-trips the time of day and the layers that are on', () => {
    const link = formatLink({ lat: 26.9238, lon: 75.8266, eye: 1900, bearing: 15, pitch: 50, time: 17 * 60 + 9, layers: ['labels', 'metro'] });
    expect(link).toBe('#26.92380,75.82660,1900,15,50,1709,LM');
    expect(parseLink(link)).toEqual({ lat: 26.9238, lon: 75.8266, eye: 1900, bearing: 15, pitch: 50, time: 1029, layers: ['labels', 'metro'] });
  });

  it('accepts no layers, and ignores a bad time', () => {
    expect(parseLink('#26.9,75.8,900,0,50,2100,-')?.layers).toEqual([]);
    expect(parseLink('#26.9,75.8,900,0,50,2575')?.time).toBeUndefined();
    expect(parseLink('#26.9,75.8,900,0,50')?.time).toBeUndefined();
  });

  it('formats the IST clock', () => {
    expect(clock(437)).toBe('07:17');
    expect(clock(1439)).toBe('23:59');
  });
});

describe('tokens', () => {
  it('uses the same Walled City pink in the scene and in tokens.css', () => {
    const css = readFileSync(resolve(__dirname, 'tokens.css'), 'utf8');
    expect(css).toContain(`--jaipur-pink: ${JAIPUR_PINK};`);
  });
});

describe('every Phase 4 control has words in both languages', () => {
  it('names layers, presets, date presets, camera buttons and About sections', () => {
    const keys = [
      'layer_labels', 'layer_wards', 'layer_walledCity', 'layer_metro', 'layer_region',
      'preset_sunrise', 'preset_midday', 'preset_golden', 'preset_night',
      'date_normal', 'date_sankranti', 'date_diwali',
      'cam_overview', 'cam_topDown', 'cam_orbit', 'cam_recentre', 'cam_zoomIn', 'cam_zoomOut', 'cam_fullscreen',
      'about_title', 'about_heights', 'about_real', 'about_generated', 'about_limits', 'about_data', 'about_build',
    ] as const;
    for (const key of keys) {
      expect(en.messages[key], key).toBeTruthy();
      expect(hi.messages[key], key).toBeTruthy();
      expect(hi.messages[key], key).not.toBe(en.messages[key]);
    }
  });
});
