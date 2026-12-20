import { afterEach, describe, expect, it, vi } from 'vitest';
import { initializeState } from '../../types/state';
import { attributeNetWorthChange, calculatePeriodReturn, esopConcentration, floatIndicator, sipStatus, summarizeOtherHoldings, totalNetWorth } from './kpis';
import { calculateCoastFire } from '../calculators/scenario-modeler';
import { createFeaturePorts } from '../../core/feature-ports';
import { calculateXirr } from '../../lib/calculations';

afterEach(() => {
  vi.useRealTimers();
});

describe('XIRR calculations', () => {
  it('counts the start month and current month inclusively for SIP invested value', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2025-01-15T12:00:00Z'));
    const state = initializeState();
    state.sip = {
      fund: {
        name: 'Test Fund',
        schemeCode: '123',
        units: 12,
        startDate: '2024-12',
        monthlyAmount: 1000,
      },
    };

    expect(sipStatus(state).funds[0].invested).toBe(2000);
  });

  it('calculates annualized return from dated cash flows', () => {
    const xirr = calculateXirr([
      { date: new Date('2024-01-01'), amount: -1000 },
      { date: new Date('2025-01-01'), amount: 1100 },
    ]);

    expect(xirr).not.toBeNull();
    expect(xirr!).toBeCloseTo(0.0997, 4);
  });

  it('returns null when cash flows do not contain both signs', () => {
    expect(calculateXirr([
      { date: new Date('2024-01-01'), amount: 1000 },
      { date: new Date('2025-01-01'), amount: 1100 },
    ])).toBeNull();
  });

  it('exposes calculated XIRR through SIP status', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2025-01-01T00:00:00Z'));
    const state = initializeState();
    state.sip = {
      fund: {
        name: 'Test Fund',
        schemeCode: '123',
        units: 12,
        startDate: '2024-01',
        monthlyAmount: 1000,
      },
    };
    state.nav = {
      '123': { schemeCode: '123', nav: 1100, timestamp: '2025-01-01T00:00:00Z', ttl: 3600000 },
    };

    const result = sipStatus(state);

    expect(result.funds[0].xirr).not.toBeNull();
    expect(result.totalXIRR).toBe(result.funds[0].xirr);
    expect(result.totalXIRRProvenance).toBe('estimated-sip');
  });

  it('uses combined dated ledger flows instead of averaging fund XIRRs', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2025-01-01T00:00:00Z'));
    const state = initializeState();
    state.sip = { fund: { name: 'Fund', schemeCode: '123', units: 10, startDate: '2024-01', monthlyAmount: 1_000 } };
    state.nav = { '123': { schemeCode: '123', nav: 150, timestamp: '2025-01-01T00:00:00Z', ttl: 3_600_000 } };
    state.transactionLedger.transactions = [
      { id: 'buy', dedupKey: 'buy', date: '2024-01-01', type: 'purchase', accountId: 'brokerage', instrumentId: 'fund', amountPaise: 100_000, costProvenance: 'exact' },
      { id: 'dividend', dedupKey: 'dividend', date: '2024-07-01', type: 'dividend', accountId: 'brokerage', instrumentId: 'fund', amountPaise: 10_000, costProvenance: 'exact' },
    ];
    const result = sipStatus(state);
    expect(result.totalXIRRProvenance).toBe('actual-ledger');
    expect(result.totalXIRR).not.toBeNull();
  });

  it('matches a known one-fund ledger reference vector', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2025-01-01T00:00:00Z'));
    const state = initializeState();
    state.sip = { fund: { name: 'Fund', schemeCode: '123', units: 11, startDate: '2024-01', monthlyAmount: 1_000 } };
    state.nav = { '123': { schemeCode: '123', nav: 100, timestamp: '2025-01-01T00:00:00Z', ttl: 3_600_000 } };
    state.transactionLedger.transactions = [
      { id: 'buy', dedupKey: 'buy', date: '2024-01-01', type: 'purchase', accountId: 'brokerage', instrumentId: 'fund', amountPaise: 100_000, costProvenance: 'exact' },
    ];
    const result = sipStatus(state);
    expect(result.totalXIRR).toBeCloseTo(0.0997136, 6);
    expect(result.totalXIRRProvenance).toBe('actual-ledger');
  });

  it('does not mix unrelated or partially covered ledger holdings into actual XIRR', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2025-01-01T00:00:00Z'));
    const state = initializeState();
    state.sip = {
      first: { name: 'First', schemeCode: '123', units: 10, startDate: '2024-01', monthlyAmount: 1_000 },
      second: { name: 'Second', schemeCode: '456', units: 10, startDate: '2024-01', monthlyAmount: 1_000 },
    };
    state.nav = {
      '123': { schemeCode: '123', nav: 100, timestamp: '2025-01-01T00:00:00Z', ttl: 3_600_000 },
      '456': { schemeCode: '456', nav: 100, timestamp: '2025-01-01T00:00:00Z', ttl: 3_600_000 },
    };
    state.transactionLedger.transactions = [
      { id: 'first', dedupKey: 'first', date: '2024-01-01', type: 'purchase', accountId: 'brokerage', instrumentId: 'first', amountPaise: 100_000, costProvenance: 'exact' },
      { id: 'unrelated', dedupKey: 'unrelated', date: '2024-01-01', type: 'purchase', accountId: 'brokerage', instrumentId: 'fd', amountPaise: 900_000, costProvenance: 'exact' },
    ];
    expect(sipStatus(state).totalXIRRProvenance).toBe('estimated-sip');
  });

  it('marks actual XIRR unavailable for stale NAVs', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2025-01-01T00:00:00Z'));
    const state = initializeState();
    state.sip = { fund: { name: 'Fund', schemeCode: '123', units: 10, startDate: '2024-01', monthlyAmount: 1_000 } };
    state.nav = { '123': { schemeCode: '123', nav: 100, timestamp: '2024-12-01T00:00:00Z', ttl: 3_600_000 } };
    state.transactionLedger.transactions = [
      { id: 'buy', dedupKey: 'buy', date: '2024-01-01', type: 'purchase', accountId: 'brokerage', instrumentId: 'fund', amountPaise: 100_000, costProvenance: 'exact' },
    ];
    const result = sipStatus(state);
    expect(result.totalXIRR).toBeNull();
    expect(result.totalXIRRProvenance).toBe('unavailable');
  });

  it('falls back to estimated XIRR when a single ledger row is future-dated', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2025-01-01T00:00:00Z'));
    const state = initializeState();
    state.sip = { fund: { name: 'Fund', schemeCode: '123', units: 200, startDate: '2024-01', monthlyAmount: 1_000 } };
    state.nav = { '123': { schemeCode: '123', nav: 200, timestamp: '2025-01-01T00:00:00Z', ttl: 3_600_000 } };
    state.transactionLedger.transactions = [
      { id: 'buy', dedupKey: 'buy', date: '2024-01-01', type: 'purchase', accountId: 'brokerage', instrumentId: 'fund', amountPaise: 100_000, costProvenance: 'exact' },
      { id: 'future', dedupKey: 'future', date: '2026-01-01', type: 'purchase', accountId: 'brokerage', instrumentId: 'fund', amountPaise: 10_000, costProvenance: 'exact' },
    ];
    const result = sipStatus(state);
    // One bad row must not null the whole portfolio XIRR: the valid row is
    // kept (previously any future-dated row nulled the portfolio), the bad
    // row is skipped, and the fund stays ledger-covered.
    expect(result.totalXIRRProvenance).toBe('actual-ledger');
    expect(result.totalXIRR).not.toBeNull();
  });

  it('skips an unparseable ledger date and keeps usable rows', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2025-01-01T00:00:00Z'));
    const state = initializeState();
    state.sip = { fund: { name: 'Fund', schemeCode: '123', units: 100, startDate: '2024-01', monthlyAmount: 1_000 } };
    state.nav = { '123': { schemeCode: '123', nav: 200, timestamp: '2025-01-01T00:00:00Z', ttl: 3_600_000 } };
    state.transactionLedger.transactions = [
      { id: 'bad-date', dedupKey: 'bad-date', date: 'not-a-date', type: 'purchase', accountId: 'brokerage', instrumentId: 'fund', amountPaise: 100_000, costProvenance: 'exact' },
    ];
    const result = sipStatus(state);
    // No usable ledger rows remain, so the SIP schedule estimate covers the fund.
    expect(result.totalXIRRProvenance).toBe('estimated-sip');
    expect(result.totalXIRR).not.toBeNull();
  });
});

describe('floatIndicator', () => {
  it('reports null drawdown when no Nifty data is available', () => {
    const state = initializeState();
    expect(floatIndicator(state)).toEqual({ niftyLevel: null, niftyHigh52w: null, drawdownPercent: null, drawdownAmount: null });
  });

  it('reports null drawdown when only a legacy 52-week high exists', () => {
    const state = initializeState();
    state.niftyHigh = 25_000;
    expect(floatIndicator(state).drawdownPercent).toBeNull();
  });

  it('computes drawdown from complete Nifty data', () => {
    const state = initializeState();
    state.niftyData = { level: 22_500, high52w: 25_000, timestamp: '2025-01-01T00:00:00Z', source: 'test' };
    const result = floatIndicator(state);
    expect(result.drawdownPercent).toBeCloseTo(10, 5);
    expect(result.drawdownAmount).toBe(2_500);
    expect(result.niftyLevel).toBe(22_500);
    expect(result.niftyHigh52w).toBe(25_000);
  });

  it('clamps a level above the 52-week high to a zero drawdown', () => {
    const state = initializeState();
    state.niftyData = { level: 26_000, high52w: 25_000, timestamp: '2025-01-01T00:00:00Z', source: 'test' };
    const result = floatIndicator(state);
    expect(result.drawdownPercent).toBe(0);
    expect(result.drawdownAmount).toBe(-1_000);
  });
});

describe('calculatePeriodReturn', () => {
  const start = new Date('2024-01-01');
  const end = new Date('2025-01-01');

  it('annualizes contributions, withdrawals, and current value inside the period', () => {
    const result = calculatePeriodReturn(
      [
        { date: new Date('2023-06-01'), amount: -500 },
        { date: new Date('2024-01-01'), amount: -1000 },
        { date: new Date('2024-07-01'), amount: 300 },
        { date: new Date('2025-01-01'), amount: 1100 },
        { date: new Date('2025-06-01'), amount: -200 },
      ],
      start,
      end,
    );
    const expected = calculateXirr([
      { date: new Date('2024-01-01'), amount: -1000 },
      { date: new Date('2024-07-01'), amount: 300 },
      { date: new Date('2025-01-01'), amount: 1100 },
    ]);

    expect(result).not.toBeNull();
    expect(result!).toBeCloseTo(expected!, 10);
    expect(result!).toBeGreaterThan(0);
  });

  it('returns null when a period endpoint is missing', () => {
    const flows = [
      { date: new Date('2024-01-01'), amount: -1000 },
      { date: new Date('2025-01-01'), amount: 1100 },
    ];

    expect(calculatePeriodReturn(flows, new Date('not-a-date'), end)).toBeNull();
    expect(calculatePeriodReturn(flows, start, new Date('not-a-date'))).toBeNull();
    expect(calculatePeriodReturn(flows, undefined as unknown as Date, end)).toBeNull();
  });

  it('returns null when fewer than two flows fall inside the period', () => {
    expect(calculatePeriodReturn(
      [
        { date: new Date('2024-01-01'), amount: -1000 },
        { date: new Date('2025-06-01'), amount: 1100 },
      ],
      start,
      end,
    )).toBeNull();
    expect(calculatePeriodReturn(
      [{ date: new Date('2023-06-01'), amount: -1000 }, { date: new Date('2025-06-01'), amount: 1100 }],
      start,
      end,
    )).toBeNull();
  });

  it('returns null when in-period flows lack a positive/negative mix', () => {
    expect(calculatePeriodReturn(
      [
        { date: new Date('2024-01-01'), amount: 1000 },
        { date: new Date('2025-01-01'), amount: 1100 },
      ],
      start,
      end,
    )).toBeNull();
    expect(calculatePeriodReturn(
      [
        { date: new Date('2024-01-01'), amount: -1000 },
        { date: new Date('2025-01-01'), amount: -1100 },
      ],
      start,
      end,
    )).toBeNull();
  });
});

describe('SIP startDate month parsing', () => {
  it('rejects non-padded or impossible start months for invested value', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-15T12:00:00Z'));
    const state = initializeState();
    state.sip = {
      singleDigit: {
        name: 'Single Digit',
        schemeCode: '123',
        units: 12,
        startDate: '2024-1',
        monthlyAmount: 1000,
      },
      impossible: {
        name: 'Impossible',
        schemeCode: '123',
        units: 12,
        startDate: '2024-13',
        monthlyAmount: 1000,
      },
    };

    const result = sipStatus(state);

    expect(result.funds.find((f) => f.key === 'singleDigit')?.invested).toBe(0);
    expect(result.funds.find((f) => f.key === 'impossible')?.invested).toBe(0);
  });

  it('counts a full YYYY-MM-DD startDate from its month', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-15T12:00:00Z'));
    const state = initializeState();
    state.sip = {
      fund: {
        name: 'Test Fund',
        schemeCode: '123',
        units: 12,
        startDate: '2026-01-01',
        monthlyAmount: 1000,
      },
    };

    expect(sipStatus(state).funds[0].invested).toBe(3000);
  });
});

describe('Other Holdings KPI calculations', () => {
  it('includes holding values and calculates value-weighted annual return', () => {
    const state = initializeState();
    state.otherHoldings = {
      gold: { name: 'Gold', amount: 100000, annualReturn: 8 },
      rental: { name: 'Rental Property', amount: 300000, annualReturn: 6 },
    };

    expect(summarizeOtherHoldings(state)).toEqual({
      totalValue: 400000,
      weightedAnnualReturn: 6.5,
    });
    expect(totalNetWorth(state).netWorth).toBe(400000);
    expect(totalNetWorth(state).breakdown.otherHoldings).toBe(400000);
  });

  it('handles missing or empty holdings safely', () => {
    const state = initializeState();
    state.otherHoldings = {};

    expect(summarizeOtherHoldings(state)).toEqual({ totalValue: 0, weightedAnnualReturn: 0 });
    expect(totalNetWorth(state).breakdown.otherHoldings).toBe(0);
  });

  it('does not count mirrored core holdings as other holdings', () => {
    const state = initializeState();
    state.fd = { fd1: { amount: 540000, currency: 'INR' } };
    state.epf = { epf1: { amount: 194000, currency: 'INR' } };
    state.bonds = { bonds1: { amount: 51270, currency: 'INR' } };
    state.otherHoldings = {
      otherHolding51: { name: 'Fixed Deposits', amount: 540000, annualReturn: 0 },
      otherHolding52: { name: 'EPF', amount: 194000, annualReturn: 0 },
      otherHolding53: { name: 'Bonds', amount: 51270, annualReturn: 0 },
      gold: { name: 'Gold', amount: 100000, annualReturn: 8 },
    };

    expect(totalNetWorth(state).breakdown.otherHoldings).toBe(100000);
    expect(totalNetWorth(state).assets).toBe(885270);
  });
});

describe('truthful valuation coverage', () => {
  it('does not turn a missing NAV into a zero-valued holding', () => {
    const state = initializeState();
    state.sip = {
      missing: { name: 'Missing NAV', schemeCode: 'missing', units: 10, startDate: '2025-01', monthlyAmount: 1000 },
    };

    const result = totalNetWorth(state);
    expect(result.netWorth).toBe(0);
    expect(result.valuation).toMatchObject({ totalHoldings: 1, pricedHoldings: 0, unpricedHoldings: 1, coveragePercent: 0, hasUnknownValues: true });
    expect(sipStatus(state).funds[0]).toMatchObject({ currentValue: null, pl: null, valuation: 'missing' });
    expect(sipStatus(state).totalPL).toBeNull();
  });

  it('retains a stale last-good NAV in the partial total and labels its provenance', () => {
    const state = initializeState();
    state.sip = {
      stale: { name: 'Stale NAV', schemeCode: 'stale', units: 10, startDate: '2025-01', monthlyAmount: 1000 },
    };
    state.nav = {
      stale: { schemeCode: 'stale', nav: 125, timestamp: new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString(), ttl: 60 * 60 * 1000, source: 'fixture' },
    };

    const result = totalNetWorth(state);
    expect(result.netWorth).toBe(1250);
    expect(result.valuation).toMatchObject({ pricedHoldings: 1, unpricedHoldings: 0, hasUnknownValues: true });
    expect(result.valuation.sources[0]).toMatchObject({ status: 'stale', source: 'fixture' });
    // Partial coverage: stale-but-valued fund contributes P&L (coverage labels it).
    expect(sipStatus(state).totalPL).not.toBeNull();
  });

  it('computes total P&L over priced funds when another fund is unpriced', () => {
    const state = initializeState();
    state.sip = {
      priced: { name: 'Priced', schemeCode: 'priced', units: 10, startDate: '2025-01', monthlyAmount: 1000, costBasis: 1000 },
      missing: { name: 'Missing', schemeCode: 'missing', units: 10, startDate: '2025-01', monthlyAmount: 1000, costBasis: 1000 },
    };
    state.nav = {
      priced: { schemeCode: 'priced', nav: 200, timestamp: new Date().toISOString(), ttl: 3_600_000 },
    };
    const result = sipStatus(state);
    expect(result.totalPL).toBe(1000);
    expect(result.valuation.coveragePercent).toBe(50);
  });

  it('counts an explicit zero valuation as priced rather than missing', () => {
    const state = initializeState();
    state.sip = {
      zero: { name: 'Zero NAV', schemeCode: 'zero', units: 0, startDate: '2025-01', monthlyAmount: 1000 },
    };

    expect(totalNetWorth(state).valuation).toMatchObject({ pricedHoldings: 1, unpricedHoldings: 0, hasUnknownValues: false });
    expect(sipStatus(state).funds[0].valuation).toBe('zero');
  });

  it('reports null coverage when no holdings exist, not a vacuous 100%', () => {
    const state = initializeState();
    expect(totalNetWorth(state).valuation.coveragePercent).toBeNull();
    expect(sipStatus(state).valuation.coveragePercent).toBeNull();
  });
});

describe('MF/SIP double-count prevention (B3)', () => {
  it('counts a fund only once when present in both MF and SIP with same schemeCode', () => {
    const state = initializeState();
    state.mf = {
      fund1: { name: 'Test Fund', schemeCode: '123', units: 10, startDate: '2025-01', monthlyAmount: 1000 },
    };
    state.sip = {
      sip1: { name: 'Test Fund', schemeCode: '123', units: 10, startDate: '2025-01', monthlyAmount: 1000 },
    };
    state.nav = {
      '123': { schemeCode: '123', nav: 100, timestamp: new Date().toISOString(), ttl: 3_600_000 },
    };

    const result = totalNetWorth(state);
    // Fund should be counted once: 10 units * 100 NAV = 1000, not 2000
    expect(result.netWorth).toBe(1000);
    expect(result.breakdown.mf).toBe(1000);
    expect(result.breakdown.sip).toBe(0);
    // Valuation source should show the fund once
    expect(result.valuation.sources.filter(s => s.holding === 'Test Fund').length).toBe(1);
  });

  it('counts a fund only once when present in both MF and SIP with same normalized name (no schemeCode)', () => {
    const state = initializeState();
    state.mf = {
      fund1: { name: 'HDFC Top 100 Fund', units: 10, startDate: '2025-01', monthlyAmount: 1000 },
    };
    state.sip = {
      sip1: { name: 'hdfc top 100 fund', units: 10, startDate: '2025-01', monthlyAmount: 1000 },
    };
    state.nav = {};

    const result = totalNetWorth(state);
    // No NAV, so netWorth = 0, but should not double-count
    expect(result.netWorth).toBe(0);
    expect(result.breakdown.mf).toBe(0);
    expect(result.breakdown.sip).toBe(0);
    // Valuation source should show the fund once
    expect(result.valuation.sources.filter(s => s.holding.toLowerCase().includes('hdfc top 100')).length).toBe(1);
  });

  it('does NOT deduplicate when funds have different schemeCodes and different names', () => {
    const state = initializeState();
    state.mf = {
      fund1: { name: 'Fund A', schemeCode: '111', units: 10, startDate: '2025-01', monthlyAmount: 1000 },
    };
    state.sip = {
      sip1: { name: 'Fund B', schemeCode: '222', units: 10, startDate: '2025-01', monthlyAmount: 1000 },
    };
    state.nav = {
      '111': { schemeCode: '111', nav: 100, timestamp: new Date().toISOString(), ttl: 3_600_000 },
      '222': { schemeCode: '222', nav: 200, timestamp: new Date().toISOString(), ttl: 3_600_000 },
    };

    const result = totalNetWorth(state);
    // Both should be counted: 10*100 + 10*200 = 3000
    expect(result.netWorth).toBe(3000);
    expect(result.breakdown.mf).toBe(1000);
    expect(result.breakdown.sip).toBe(2000);
  });
});

describe('roadmap calculations', () => {
  it('exposes the canonical net-worth calculator through feature ports', () => {
    expect(createFeaturePorts().calculations.totalNetWorth).toBe(totalNetWorth);
  });

  it('attributes net-worth change between contributions and investment return', () => {
    expect(attributeNetWorthChange(100000, 130000, 20000)).toEqual({
      startingValue: 100000,
      contributions: 20000,
      investmentReturn: 10000,
      endingValue: 130000,
    });
  });

  it('calculates Coast FIRE age when growth alone reaches target', () => {
    const result = calculateCoastFire(1000000, 2000000, 0.1, 30, 40);
    expect(result.coastAge).toBe(30);
    expect(result.yearsToCoast).toBe(0);
  });

  it('calculates employer-equity concentration against assets', () => {
    const state = initializeState();
    state.esop = { employer: { amount: 250000, currency: 'INR' } };
    state.otherHoldings = { savings: { name: 'Savings', amount: 750000, annualReturn: 4 } };
    expect(esopConcentration(state)).toBe(0.25);
  });
});
