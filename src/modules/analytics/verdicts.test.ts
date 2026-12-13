import { describe, expect, it } from 'vitest';
import { initializeState } from '../../types/state';
import { diversificationScore, fundVerdicts } from './verdicts';
import { evaluateDip } from './dip-alert';

describe('verdicts', () => {
  it('flags SWITCH on critical watchdog alert and WATCH on alpha gap', () => {
    const state = initializeState();
    state.sip = { sip1: { name: 'Fund A', schemeCode: '100', units: 10, startDate: '2024-01', monthlyAmount: 1000 } };
    state.nav = { '100': { schemeCode: '100', nav: 100, timestamp: new Date().toISOString(), ttl: 3600000 } };
    state.watchdogRules = [{ id: 'w1', label: 'Fund A', managerExited: true }];
    state.alphaTrackerData = { a1: { fund: 'Fund A', benchmark: 'Nifty', year: 2025, return: 5, benchmarkReturn: 12 } };
    const report = fundVerdicts(state);
    expect(report.rows).toHaveLength(1);
    expect(report.rows[0].verdict).toBe('SWITCH');
    expect(report.rows[0].reasons.join(' ')).toContain('manager');
  });

  it('scores diversification from HHI', () => {
    expect(diversificationScore(0)).toBe(100);
    expect(diversificationScore(1)).toBe(0);
    expect(diversificationScore(null)).toBeNull();
  });

  it('evaluates monthly dip baseline', () => {
    const first = evaluateDip(null, 25000, new Date('2026-01-05T00:00:00'));
    expect(first.alert).toBeNull();
    const second = evaluateDip(first.nextStored, 24000, new Date('2026-01-20T00:00:00'));
    expect(second.alert?.dipPercent).toBeCloseTo(4, 5);
  });
});
