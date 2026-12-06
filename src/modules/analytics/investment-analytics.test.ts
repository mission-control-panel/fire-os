import { describe, expect, it } from 'vitest';
import { concentration, currencyExposure, expenseRatio, fundOverlap, riskMetrics, sectorExposure } from './investment-analytics';

const holdings = [
  { id: 'a', value: 600, currency: 'INR', sector: 'equity', fundId: 'fund-a', expenseRatio: 1 },
  { id: 'b', value: 300, currency: 'USD', sector: 'debt', fundId: 'fund-b', expenseRatio: 2 },
  { id: 'c', value: 100, currency: 'INR', sector: 'equity' },
] as const;

describe('investment analytics', () => {
  it('aggregates sourced currency and sector exposures', () => {
    expect(currencyExposure(holdings).rows).toEqual([{ label: 'INR', value: 700, percentage: 70 }, { label: 'USD', value: 300, percentage: 30 }]);
    expect(sectorExposure([...holdings, { id: 'd', value: 50, currency: 'INR' }])).toMatchObject({ status: 'insufficient-data', missingCount: 1, totalValue: 1000 });
  });

  it('calculates concentration and weighted sourced expenses', () => {
    expect(concentration(holdings)).toMatchObject({ topHoldingId: 'a', topHoldingPercentage: 60 });
    expect(concentration(holdings).herfindahlIndex).toBeCloseTo(0.46);
    expect(expenseRatio(holdings)).toMatchObject({ status: 'insufficient-data', sourcedValue: 900, weightedExpenseRatio: 1.3333333333333333, missingCount: 1 });
  });

  it('reports overlap only from explicit constituent weights', () => {
    const result = fundOverlap([{ ...holdings[0], constituents: { alpha: 0.6, beta: 0.4 } }, { ...holdings[1], constituents: { alpha: 0.2, gamma: 0.8 } }, { ...holdings[2], fundId: 'fund-c' }]);
    expect(result).toMatchObject({ status: 'insufficient-data', missingCount: 1 });
    expect(result.rows).toEqual([{ leftFundId: 'fund-a', rightFundId: 'fund-b', overlap: 0.2 }]);
  });

  it('requires a real ordered series for volatility and drawdown', () => {
    expect(riskMetrics([{ date: '2026-01-01', value: 100 }, { date: '2026-01-02', value: 110 }, { date: '2026-01-03', value: 99 }])).toMatchObject({ status: 'available', observations: 3 });
    expect(riskMetrics([{ date: '2026-01-01', value: 100 }, { date: '2026-01-02', value: 110 }, { date: '2026-01-03', value: 99 }]).maxDrawdown).toBeCloseTo(-0.1);
    expect(riskMetrics([{ date: '2026-01-01', value: 100 }]).status).toBe('insufficient-data');
    expect(riskMetrics([{ date: '2026-01-02', value: 100 }, { date: '2026-01-01', value: 101 }]).status).toBe('unavailable');
  });
});

// ---- edge cases for fundOverlap ----

it('reports unavailable for empty holdings', () => {
  expect(fundOverlap([])).toMatchObject({ status: 'unavailable', rows: [], missingCount: 0 });
});

it('reports unavailable when holdings have no fundId', () => {
  expect(fundOverlap([{ id: 'a', value: 100, currency: 'INR' }])).toMatchObject({ status: 'unavailable', rows: [], missingCount: 0 });
});

it('reports available when holdings have valid constituent weights across different fundIds', () => {
  const result = fundOverlap([{ id: 'a', value: 100, currency: 'INR', fundId: 'fund-a', constituents: { x: 0.5, y: 0.5 } }, { id: 'b', value: 100, currency: 'INR', fundId: 'fund-b', constituents: { x: 0.3, z: 0.7 } }]);
  expect(result.status).toBe('available');
  expect(result.rows.length).toBeGreaterThan(0);
  expect(result.rows[0].overlap).toBeGreaterThan(0);
});

// ---- edge cases for riskMetrics ----

it('calculates volatility and drawdown for exactly 2 observations', () => {
  expect(riskMetrics([{ date: '2026-01-01', value: 100 }, { date: '2026-01-02', value: 110 }])).toMatchObject({ status: 'available', observations: 2 });
});

it('reports unavailable for non-positive values', () => {
  expect(riskMetrics([{ date: '2026-01-01', value: 100 }, { date: '2026-01-02', value: 0 }]).status).toBe('unavailable');
  expect(riskMetrics([{ date: '2026-01-01', value: 100 }, { date: '2026-01-02', value: -10 }]).status).toBe('unavailable');
  expect(riskMetrics([{ date: '2026-01-01', value: 100 }, { date: '2026-01-02', value: NaN }]).status).toBe('unavailable');
});

it('reports unavailable for invalid date strings', () => {
  expect(riskMetrics([{ date: 'not-a-date', value: 100 }, { date: '2026-01-02', value: 110 }]).status).toBe('unavailable');
  expect(riskMetrics([{ date: '2026-01-01', value: 100 }, { date: 'also-not-a-date', value: 110 }]).status).toBe('unavailable');
});

it('reports unavailable for unordered (duplicate/earlier) timestamps', () => {
  expect(riskMetrics([{ date: '2026-01-01', value: 100 }, { date: '2026-01-01', value: 110 }]).status).toBe('unavailable');
  expect(riskMetrics([{ date: '2026-01-02', value: 100 }, { date: '2026-01-01', value: 110 }]).status).toBe('unavailable');
});

it('reports insufficient-data when all expense ratios are missing', () => {
  expect(expenseRatio([{ id: 'a', value: 500, currency: 'INR' }, { id: 'b', value: 300, currency: 'USD' }])).toMatchObject({ status: 'insufficient-data', sourcedValue: 0, weightedExpenseRatio: null, missingCount: 2 });
});

it('reports unavailable for holdings with expense ratio outside valid range', () => {
  expect(expenseRatio([{ id: 'a', value: 500, currency: 'INR', expenseRatio: -5 }]).status).toBe('unavailable');
  expect(expenseRatio([{ id: 'a', value: 500, currency: 'INR', expenseRatio: 150 }]).status).toBe('unavailable');
  expect(expenseRatio([{ id: 'a', value: 500, currency: 'INR', expenseRatio: NaN }]).status).toBe('unavailable');
  expect(expenseRatio([{ id: 'a', value: 500, currency: 'INR', expenseRatio: Infinity }]).status).toBe('unavailable');
});

// ---- empty holdings for all functions ----

it('currencyExposure returns unavailable for empty holdings', () => {
  expect(currencyExposure([])).toMatchObject({ status: 'unavailable', totalValue: null, rows: [], missingCount: 0 });
});

it('sectorExposure returns unavailable for empty holdings', () => {
  expect(sectorExposure([])).toMatchObject({ status: 'unavailable', totalValue: null, rows: [], missingCount: 0 });
});

it('concentration returns unavailable for empty holdings', () => {
  expect(concentration([])).toMatchObject({ status: 'unavailable', totalValue: null, topHoldingId: null, topHoldingValue: null, topHoldingPercentage: null, herfindahlIndex: null });
});

it('expenseRatio returns unavailable for empty holdings', () => {
  expect(expenseRatio([])).toMatchObject({ status: 'unavailable', weightedExpenseRatio: null, sourcedValue: 0, missingCount: 0 });
});

it('fundOverlap returns unavailable for empty holdings (regression)', () => {
  expect(fundOverlap([])).toMatchObject({ status: 'unavailable', rows: [], missingCount: 0 });
});

it('riskMetrics returns insufficient-data for empty points array', () => {
  expect(riskMetrics([])).toMatchObject({ status: 'insufficient-data', observations: 0, annualizedVolatility: null, maxDrawdown: null });
});

it('riskMetrics handles NaN/Infinity values gracefully', () => {
  expect(riskMetrics([{ date: '2026-01-01', value: NaN }, { date: '2026-01-02', value: 110 }]).status).toBe('unavailable');
  expect(riskMetrics([{ date: '2026-01-01', value: Infinity }, { date: '2026-01-02', value: 110 }]).status).toBe('unavailable');
  expect(riskMetrics([{ date: '2026-01-01', value: 100 }, { date: '2026-01-02', value: Infinity }]).status).toBe('unavailable');
});
