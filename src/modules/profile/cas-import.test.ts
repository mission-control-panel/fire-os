import { describe, expect, it } from 'vitest';
import { planCasImport } from './cas-import';
import type { SIPFund } from '../../types/portfolio';
import type { DematHolding } from '../../types/portfolio';
import type { CASParseResult, CASHolding } from './pdf-parser';
import { initializeState } from '../../types/state';

function makeState() {
  const state = initializeState();
  state.sip = {
    sip1: {
      name: 'Parag Parikh Flexi Cap Direct Growth',
      schemeCode: '122639',
      units: 1000,
      startDate: '2023-01',
      monthlyAmount: 5000,
      costBasis: 400000,
    },
  };
  state.demat = {
    demat1: {
      isin: 'INE002A01019',
      name: 'Infosys Limited',
      quantity: 50,
      currentValue: 50000,
    },
  };
  return state;
}

/**
 * Regression for CAS import (issue #14): a CAS import must merge into existing
 * holdings instead of wiping the section. Existing monthlyAmount / startDate /
 * costBasis and demat ISINs are preserved; only statement-derived values are
 * updated.
 */
describe('CAS import merge', () => {
  it('preserves user-set SIP fields and only updates statement-derived values', () => {
    const state = makeState();
    const holding: CASHolding = {
      type: 'soa',
      identifier: '123456789',
      schemeName: 'Parag Parikh Flexi Cap Direct Growth',
      schemeCode: '',
      investedValue: 500000,
      balanceUnits: 1200,
      navDate: '2026-09-15',
      nav: 420.5,
      marketValue: 500000,
      gainLossAbs: 0,
      gainLossPct: 0,
    };
    const result: CASParseResult = {
      asOnDate: '2026-09-30',
      kind: 'SUMMARY',
      investor: { name: 'Test', pan: 'ABCDE1234F', email: '', mobile: '' },
      holdings: [holding],
    };

    const plan = planCasImport(
      { sip: state.sip, mf: state.mf, demat: state.demat },
      result,
    );

    const merged: Record<string, SIPFund> = plan.sip;
    const existingKey = Object.keys(merged)[0];
    expect(existingKey).toBe('sip1');
    expect(merged[existingKey].monthlyAmount).toBe(5000);
    expect(merged[existingKey].startDate).toBe('2023-01');
    expect(merged[existingKey].costBasis).toBe(400000);
    expect(merged[existingKey].units).toBe(1200);
    expect(merged[existingKey].schemeCode).toBe('122639');
    expect(plan.added.length).toBe(0);
  });

  it('adds new SIP funds from a new CAS statement', () => {
    const state = makeState();
    const result: CASParseResult = {
      asOnDate: '2026-09-30',
      kind: 'SUMMARY',
      investor: { name: 'Test', pan: 'ABCDE1234F', email: '', mobile: '' },
      holdings: [
        {
          type: 'soa',
          identifier: '999',
          schemeName: 'Nippon India Growth Fund',
          schemeCode: '118778',
          investedValue: 100000,
          balanceUnits: 500,
          navDate: '2026-09-01',
          nav: 200,
          marketValue: 100000,
          gainLossAbs: 0,
          gainLossPct: 0,
        },
      ],
    };

    const plan = planCasImport({ sip: state.sip, mf: state.mf, demat: state.demat }, result);
    const keys = Object.keys(plan.sip);
    expect(keys).toContain('sip1');
    expect(keys).toContain('sip2');
    expect(plan.sip['sip2'].monthlyAmount).toBe(0);
    expect(plan.sip['sip2'].units).toBe(500);
    expect(plan.sip['sip2'].schemeCode).toBe('118778');
    expect(plan.added.length).toBe(1);
  });

  it('fills a blank schemeCode from CAS on match and preserves an existing code', () => {
    const state = makeState();
    state.sip.sip1.schemeCode = '';
    const result: CASParseResult = {
      asOnDate: '2026-09-30',
      kind: 'SUMMARY',
      investor: { name: 'Test', pan: 'ABCDE1234F', email: '', mobile: '' },
      holdings: [
        {
          type: 'soa',
          identifier: '123456789',
          schemeName: 'Parag Parikh Flexi Cap Direct Growth',
          schemeCode: '122639',
          investedValue: 500000,
          balanceUnits: 1200,
          navDate: '2026-09-15',
          nav: 420.5,
          marketValue: 500000,
          gainLossAbs: 0,
          gainLossPct: 0,
        },
      ],
    };
    const plan = planCasImport({ sip: state.sip, mf: state.mf, demat: state.demat }, result);
    expect(plan.sip['sip1'].schemeCode).toBe('122639');
  });

  it('does not delete SIPs absent from the statement', () => {
    const state = makeState();
    state.sip.sip2 = {
      name: 'HDFC Top 100',
      units: 200,
      startDate: '2022-01',
      monthlyAmount: 3000,
      costBasis: 50000,
    };
    const result: CASParseResult = {
      asOnDate: '2026-09-30',
      kind: 'SUMMARY',
      investor: { name: 'Test', pan: 'ABCDE1234F', email: '', mobile: '' },
      holdings: [],
    };
    const plan = planCasImport({ sip: state.sip, mf: state.mf, demat: state.demat }, result);
    expect(Object.keys(plan.sip).sort()).toEqual(['sip1', 'sip2']);
    expect(plan.untouched.length).toBe(2);
  });

  it('merges demat holdings by name and preserves an existing ISIN', () => {
    const state = makeState();
    const result: CASParseResult = {
      asOnDate: '2026-09-30',
      kind: 'SUMMARY',
      investor: { name: 'Test', pan: 'ABCDE1234F', email: '', mobile: '' },
      holdings: [
        {
          type: 'demat',
          identifier: 'ACCT-1',
          schemeName: 'Infosys Limited',
          schemeCode: '',
          investedValue: 50000,
          balanceUnits: 60,
          navDate: '',
          nav: 850,
          marketValue: 51000,
          gainLossAbs: 1000,
          gainLossPct: 0.02,
        },
      ],
    };
    const plan = planCasImport({ sip: state.sip, mf: state.mf, demat: state.demat }, result);
    const merged: Record<string, DematHolding> = plan.demat;
    const key = Object.keys(merged)[0];
    expect(merged[key].isin).toBe('INE002A01019');
    expect(merged[key].quantity).toBe(60);
    expect(merged[key].name).toBe('Infosys Limited');
  });

  // Regression (B3): a fund that already lives in `mf` and reappears in a CAS
  // statement must be updated in place in `mf`, not duplicated into `sip` —
  // duplicating it double-counts the fund in totalNetWorth.
  describe('mf dedupe (B3)', () => {
    function soaResult(name: string, units: number, schemeCode = '122639'): CASParseResult {
      return {
        asOnDate: '2026-09-30',
        kind: 'SUMMARY',
        investor: { name: 'Test', pan: 'ABCDE1234F', email: '', mobile: '' },
        holdings: [
          {
            type: 'soa',
            identifier: '123456789',
            schemeName: name,
            schemeCode,
            investedValue: 500000,
            balanceUnits: units,
            navDate: '2026-09-15',
            nav: 420.5,
            marketValue: 500000,
            gainLossAbs: 0,
            gainLossPct: 0,
          },
        ],
      };
    }

    it('updates an mf holding in place instead of duplicating it into sip', () => {
      const state = makeState();
      state.mf = {
        mf1: {
          name: 'Parag Parikh Flexi Cap Direct Growth',
          units: 1000,
          startDate: '2023-01',
          monthlyAmount: 5000,
          costBasis: 400000,
        },
      };
      // Also present in sip to simulate the double-count state the bug creates.
      state.sip.sip1.units = 1000;

      const plan = planCasImport({ sip: state.sip, mf: state.mf, demat: state.demat }, soaResult('Parag Parikh Flexi Cap Direct Growth', 1200));

      expect(plan.mf.mf1.units).toBe(1200);
      expect(plan.mf.mf1.monthlyAmount).toBe(5000);
      // The fund must NOT be re-added/updated in the sip bucket because of the mf match.
      expect(plan.sip).toEqual(state.sip);
      expect(plan.added.length).toBe(0);
      expect(plan.updated.length).toBe(1);
      // The un-matched sip entry passes through unchanged.
      expect(plan.untouched.length).toBe(1);
    });

    it('adds a new fund to sip when it is absent from both mf and sip', () => {
      const state = makeState();
      state.mf = {
        mf1: {
          name: 'UTI Nifty 50 Index Fund',
          units: 300,
          startDate: '2024-01',
          monthlyAmount: 2000,
        },
      };

      const plan = planCasImport({ sip: state.sip, mf: state.mf, demat: state.demat }, soaResult('Nippon India Growth Fund', 500, '118778'));

      expect(plan.sip.sip2.units).toBe(500);
      expect(plan.added).toEqual(['Nippon India Growth Fund']);
      // The mf holding absent from the statement passes through unchanged.
      expect(plan.mf).toEqual(state.mf);
    });

    it('passes through mf funds not mentioned in the statement', () => {
      const state = makeState();
      state.mf = {
        mf1: {
          name: 'UTI Nifty 50 Index Fund',
          units: 300,
          startDate: '2024-01',
          monthlyAmount: 2000,
        },
      };

      const plan = planCasImport({ sip: state.sip, mf: state.mf, demat: state.demat }, soaResult('Parag Parikh Flexi Cap Direct Growth', 1200));

      expect(plan.mf).toEqual(state.mf);
    });
  });
});
