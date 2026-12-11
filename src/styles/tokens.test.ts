import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';

/**
 * Regression guard for the production cascade-order defect: the bundler emits
 * `tokens.css` after `tokens-oklch.css`, so any conflicting value in the
 * legacy file silently wins in production while dev (import order) looks
 * correct. The two files must agree on every shared token; this pins the
 * brand/semantic set that shipped amber `#F59E0B` over the OKLCH blue.
 */
const read = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), 'utf-8');

const SHARED = [
  '--color-primary',
  '--color-primary-dark',
  '--color-secondary',
  '--color-warning',
  '--bg-primary',
  '--bg-secondary',
  '--text-primary',
  '--text-secondary',
  '--border-primary',
  '--card-bg',
  '--input-bg',
  '--status-good-text',
  '--status-bad-text',
  '--status-warn-text',
] as const;

function valuesOf(css: string, token: string): string[] {
  return [...css.matchAll(new RegExp(`${token}:\\s*([^;]+);`, 'g'))].map((m) => m[1].trim());
}

describe('legacy tokens.css agrees with tokens-oklch.css', () => {
  const legacy = read('src/styles/tokens.css');
  const oklch = read('src/styles/tokens-oklch.css');

  it.each(SHARED)('%s: every legacy value exists in the OKLCH palette', (token) => {
    // Each file legitimately carries light + dark variants; the invariant is
    // that the legacy file introduces no value of its own, so bundle order
    // cannot change the computed result.
    const palette = new Set(valuesOf(oklch, token));
    for (const value of valuesOf(legacy, token)) {
      expect(palette.has(value), `${token}: ${value} not in OKLCH palette`).toBe(true);
    }
  });

  it('legacy file carries no pre-OKLCH amber primary', () => {
    expect(legacy).not.toContain('--color-primary: #F59E0B');
    expect(legacy).not.toContain('--color-primary:#F59E0B');
  });
});
