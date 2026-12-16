import { describe, expect, it } from 'vitest';
import { parseLatestIndiaInflation } from './inflation';

describe('parseLatestIndiaInflation', () => {
  it('returns the newest finite observation from a World Bank payload', () => {
    const payload = [
      { page: 1 },
      [
        { date: '2024', value: 4.95 },
        { date: '2025', value: 2.4 },
        { date: '2026', value: null },
      ],
    ];
    expect(parseLatestIndiaInflation(payload)).toEqual({ ratePercent: 2.4, year: 2025, source: 'World Bank' });
  });

  it('rejects malformed payloads', () => {
    expect(parseLatestIndiaInflation(null)).toBeNull();
    expect(parseLatestIndiaInflation({})).toBeNull();
    expect(parseLatestIndiaInflation([{}, 'nope'])).toBeNull();
    expect(parseLatestIndiaInflation([{}, [{ date: 'x', value: 'high' }]])).toBeNull();
    expect(parseLatestIndiaInflation([{}, [{ date: '2025', value: 500 }]])).toBeNull();
  });
});
