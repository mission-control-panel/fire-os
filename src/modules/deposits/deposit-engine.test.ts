import { describe, expect, it } from 'vitest';
import { fdMaturityValue, monthsBetween, rdCurrentValue, rdMaturityValue } from './deposit-engine';

describe('deposit-engine', () => {
  it('counts whole months between dates', () => {
    expect(monthsBetween('2026-01-15', '2026-07-15')).toBe(6);
    expect(monthsBetween('2026-01-15', '2026-07-14')).toBe(5);
  });

  it('compounds FD to maturity', () => {
    const value = fdMaturityValue({ amount: 100000, currency: 'INR', ratePercent: 10, startDate: '2026-01-01', maturityDate: '2027-01-01', compoundingPerYear: 1 });
    expect(value).toBeCloseTo(110000, 0);
    expect(fdMaturityValue({ amount: 100000, currency: 'INR' })).toBeNull();
  });

  it('accumulates RD deposits with interest', () => {
    const rd = { bank: 'HDFC', monthlyAmount: 10000, ratePercent: 0, startDate: '2026-01-01', maturityDate: '2027-01-01' };
    expect(rdMaturityValue(rd)).toBe(120000);
    expect(rdCurrentValue(rd, new Date('2026-07-01T00:00:00'))).toBe(60000);
  });
});
