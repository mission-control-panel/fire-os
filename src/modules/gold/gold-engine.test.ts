import { describe, expect, it } from 'vitest';
import { pureGramsOf, valueGold } from './gold-engine';

describe('gold-engine', () => {
  it('adjusts physical gold by purity', () => {
    expect(pureGramsOf({ kind: 'coin', grams: 10, purityKarat: 22 })).toBeCloseTo(9.1667, 3);
    expect(pureGramsOf({ kind: 'bar', grams: 10, purityKarat: 24 })).toBe(10);
  });

  it('values SGB + physical at spot and falls back to cost', () => {
    const gold = {
      sgb: [{ tranche: '2024-25', grams: 10, purchasePricePerGram: 6000, issueDate: '2024-01-01', maturityDate: '2032-01-01' }],
      physical: [{ kind: 'coin' as const, grams: 10, purityKarat: 24, purchasePrice: 70000 }],
    };
    const priced = valueGold(gold, 8000);
    expect(priced.priced).toBe(true);
    expect(priced.sgbValue).toBe(80000);
    expect(priced.physicalValue).toBe(80000);
    expect(priced.totalValue).toBe(160000);
    const cost = valueGold(gold, null);
    expect(cost.priced).toBe(false);
    expect(cost.totalValue).toBe(60000 + 70000);
  });
});
