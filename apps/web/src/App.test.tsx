import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { App } from './App';

/** The text a reader gets: tags and React's comment markers removed. */
function visibleText(markup: string): string {
  return markup.replace(/<!--.*?-->/g, '').replace(/<[^>]+>/g, '');
}

describe('App (Phase 0)', () => {
  const markup = renderToStaticMarkup(<App />);

  it('shows the wordmark "JAIPUR जयपुर"', () => {
    expect(visibleText(markup)).toBe('JAIPUR जयपुर');
  });

  it('puts the wordmark in the page heading', () => {
    expect(markup).toMatch(/<h1[^>]*class="wordmark"/);
  });

  it('marks each script with its language', () => {
    expect(markup).toContain('lang="en">JAIPUR<');
    expect(markup).toContain('lang="hi">जयपुर<');
  });
});
