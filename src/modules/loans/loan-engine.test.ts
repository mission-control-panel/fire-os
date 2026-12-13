import { describe, expect, it } from 'vitest';
import { emiFor, nextEmiDate, prepayImpact } from './loan-engine';

describe('loan-engine', () => {
  it('computes EMI and zero-rate fallback', () => {
    expect(emiFor(120000, 0, 12)).toBe(10000);
    const emi = emiFor(1000000, 12, 60);
    expect(emi).not.toBeNull();
    expect(emi as number).toBeGreaterThan(20000);
    expect(emi as number).toBeLessThan(23000);
  });

  it('prepayment saves interest and months', () => {
    const result = prepayImpact({ name: 'Home', amount: 1000000, annualRatePercent: 12, emiAmount: emiFor(1000000, 12, 60) as number }, 200000);
    expect(result.monthsWithoutPrepay).toBeGreaterThan(0);
    expect(result.monthsWithPrepay as number).toBeLessThan(result.monthsWithoutPrepay as number);
    expect(result.interestSaved as number).toBeGreaterThan(0);
  });

  it('next EMI date rolls to next month after due day', () => {
    expect(nextEmiDate({ name: 'X', amount: 1, dueDay: 5 }, new Date(2026, 0, 10))).toBe('2026-02-05');
    expect(nextEmiDate({ name: 'X', amount: 1, dueDay: 5 }, new Date(2026, 0, 3))).toBe('2026-01-05');
    expect(nextEmiDate({ name: 'X', amount: 1 }, new Date(2026, 0, 3))).toBeNull();
  });
});
