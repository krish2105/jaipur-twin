import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { App } from './App';
import { distance, formatLink, indianNumber, latLon, parseLink } from './format';

describe('App shell (first render, before the engine reports)', () => {
  const markup = renderToStaticMarkup(<App />);

  it('puts the wordmark in a page heading, each script marked with its language', () => {
    expect(markup).toMatch(/<h1[^>]*class="wordmark"/);
    expect(markup).toContain('lang="en">JAIPUR<');
    expect(markup).toContain('lang="hi">जयपुर<');
  });

  it('shows the loading screen with the first real stage name', () => {
    expect(markup).toContain('Laying out the Aravalli terrain');
    expect(markup).toContain('role="status"');
  });

  it('always shows the notice that the model is not an official system', () => {
    expect(markup).toContain('Not an official system.');
  });

  it('gives the canvas an accessible name and keyboard focus', () => {
    expect(markup).toMatch(/<canvas[^>]*tabindex="0"[^>]*aria-label="3D map of Jaipur/);
  });

  it('offers Auto and the five detail tiers', () => {
    for (const name of ['Auto', 'Lite', 'Low', 'Medium', 'High', 'Ultra']) expect(markup).toContain(`>${name}<`);
  });
});

describe('formats', () => {
  it('groups digits the Indian way', () => {
    expect(indianNumber(856203)).toBe('8,56,203');
    expect(indianNumber(594244)).toBe('5,94,244');
  });

  it('shows metres under a kilometre and kilometres above', () => {
    expect(distance(412.4)).toBe('412 m');
    expect(distance(2450)).toBe('2.5 km');
  });

  it('writes latitude and longitude to four decimals', () => {
    expect(latLon(26.92378, 75.82656)).toBe('26.9238° N, 75.8266° E');
  });

  it('round-trips a deep link and refuses a broken one', () => {
    const link = formatLink({ lat: 26.9238, lon: 75.8266, eye: 1912.4, bearing: 15.2, pitch: 49.6 });
    expect(link).toBe('#26.92380,75.82660,1912,15,50');
    expect(parseLink(link)).toEqual({ lat: 26.9238, lon: 75.8266, eye: 1912, bearing: 15, pitch: 50 });
    expect(parseLink('#hello')).toBeNull();
    expect(parseLink('#26.9,75.8,0,0,50')).toBeNull();
    expect(parseLink('')).toBeNull();
  });
});
