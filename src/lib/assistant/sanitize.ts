/**
 * Sanitization helpers for assistant context building.
 * Redacts PII, buckets exact balances to ranges, and limits payload scope.
 * All functions are pure and unit-testable.
 *
 * Valuation reuses the same totalNetWorth KPI the dashboard uses so
 * assistant context never diverges from displayed values.
 */

import type { FireOSState } from '../../types/state';
import type { NiftyData } from '../../types/api';
import { totalNetWorth } from '../../modules/dashboard/kpis';
import { projectDefaultRetirement } from '../../modules/retirement/retirement-engine';
import { portfolioSafetyReport } from '../../modules/financial-safety/safety-engine';
import { resolveAssumptions } from '../../types/portfolio';
import { ASSISTANT_TOOL_NAMES, runAssistantTool } from './tools';

export type BalanceRange = '<1L' | '1–5L' | '5–25L' | '25L–1Cr' | '1Cr+';

/** Exact values included for the assistant's read-only portfolio analysis. */
export interface ExactContext {
  netWorth: number;
  fiTarget: number;
  /** Annual ₹ — derived from stored monthly `profile.monthlyExpenses` × 12. */
  annualExpenses: number;
  /** Monthly ₹ — raw stored `profile.monthlyExpenses`. */
  monthlyExpenses: number;
  monthlySipContribution: number;
  holdings: Record<string, number>;
}

export interface NiftyContext {
  level: number;
  high52w: number;
  drawdownPercent: number;
  asOf: string;
  ageMinutes: number;
  freshness: 'fresh' | 'stale';
  source: string;
  status: string;
}

export interface SanitizedContext {
  /** Non-identifiable user label; never the real name */
  userLabel: string;
  /** Age band derived from profile.age; DOB itself is never sent */
  ageBand: string;
  /** Tax slab rate from profile */
  taxSlabRate: number | null;
  /** FI target range */
  fiTargetRange: BalanceRange;
  /** Holdings counts + range totals per class */
  holdingsSummary: Record<string, { count: number; totalRange: BalanceRange }>;
  /** Net worth range */
  netWorthRange: BalanceRange;
  /** Aggregation confidence; unknown valuations must not be treated as losses. */
  valuation: { coveragePercent: number | null; unpricedHoldings: number; staleHoldings: number; status: 'complete' | 'partial' };
  /** Same deterministic retirement engine used by the dashboard, reduced to safe ranges. */
  retirementProjection: {
    status: 'projected' | 'already-retired' | 'unreachable' | 'unavailable';
    uncertainty: 'assumptions' | 'insufficient-data';
    fireEligibleCorpusRange: BalanceRange;
    requiredCorpusRange: BalanceRange | 'unavailable';
    shortfallRange: BalanceRange | 'unavailable';
  };
  /** Shared read-only liquidity, crash and allocation safety results. */
  safety: {
    liquidityStatus: 'available' | 'insufficient-data' | 'unavailable';
    runway: '<6 months' | '6–12 months' | '12+ months' | 'unavailable';
    accessibleValueRange: BalanceRange | 'unavailable';
    crashStatus: 'available' | 'insufficient-data' | 'unavailable';
    driftActions: number | 'unavailable';
  };
  /** Public Nifty 50 market data; null when no valid cached value exists */
  nifty50: NiftyContext | null;
  /** Profile fields that affect advice, masked */
  profileMasked: {
    /** Annual ₹ bucket — derived from stored monthly × 12 (legacy key name). */
    monthlyExpenses: BalanceRange;
    fiTarget: BalanceRange;
  };
  /** Deterministic read-only tools whose engines ground this context (FIRE26-21). */
  deterministicTools: string[];
  goalStatuses: string[];
  insuranceGap: { termGapRange: BalanceRange; healthGapRange: BalanceRange };
  /**
   * Tasks (id/title/due date/done only; notes and createdAt never included),
   * present only when the user opted in via assistant.shareTasks. Empty
   * otherwise, so task titles never reach the model by default.
   */
  tasks: Array<{ id: string; title: string; dueDate: string | null; done: boolean }>;
  /** Whether exact context is included in this request. */
  sendExact: boolean;
  exact?: ExactContext;
}

/**
 * Convert a numeric rupee value to a balance range bucket.
 * Buckets: <1L (100k), 1–5L, 5–25L, 25L–1Cr, 1Cr+ (10M).
 */
export function bucketBalance(amount: number): BalanceRange {
  if (amount < 100000) return '<1L';
  if (amount < 500000) return '1–5L';
  if (amount < 2500000) return '5–25L';
  if (amount < 10000000) return '25L–1Cr';
  return '1Cr+';
}

const HOLDING_KEYS = [
  'mf',
  'sip',
  'fd',
  'epf',
  'esop',
  'bonds',
  'otherHoldings',
  'demat',
  'rd',
  'gold',
  'govSchemes',
  'retirementAccounts',
  'realty',
] as const;

const NIFTY_FRESHNESS_MS = 60 * 60 * 1000;

function sanitizeNiftyData(data: NiftyData | undefined, now: number): NiftyContext | null {
  if (!data || !Number.isFinite(data.level) || data.level <= 0
    || !Number.isFinite(data.high52w) || data.high52w <= 0
    || !Number.isFinite(Date.parse(data.timestamp))) {
    return null;
  }

  const ageMs = Math.max(0, now - Date.parse(data.timestamp));
  return {
    level: data.level,
    high52w: data.high52w,
    drawdownPercent: Number((((data.high52w - data.level) / data.high52w) * 100).toFixed(2)),
    asOf: data.timestamp,
    ageMinutes: Math.floor(ageMs / 60_000),
    freshness: ageMs <= NIFTY_FRESHNESS_MS ? 'fresh' : 'stale',
    source: data.source,
    status: data.status ?? 'legacy',
  };
}

type HoldingKey = (typeof HOLDING_KEYS)[number];

/**
 * Build a minimal sanitized context summary from a FireOSState.
 * Never includes: uid, email, real name, DOB, raw NAV cache, full fund maps,
 * transaction IDs, or expenses lists.
 * Exact figures are attached when sendExact is true.
 */
export function buildContextSummary(
  state: FireOSState,
  sendExact: boolean = false
): SanitizedContext {
  const profile = state.profile;

  const age = Number.isFinite(profile.age) ? profile.age : 0;
  const ageBand = age < 30 ? '20s' : age < 40 ? '30s' : age < 50 ? '40s' : '50s+';

  const { netWorth, breakdown, liabilities, valuation } = totalNetWorth(state);
  const monthlySipContribution = Object.values(state.sip).reduce(
    (sum, fund) => sum + (Number.isFinite(fund.monthlyAmount) ? fund.monthlyAmount : 0),
    0,
  );
  const now = Date.now();

  const holdingsSummary: Record<string, { count: number; totalRange: BalanceRange }> = {};
  const exactHoldings: Record<string, number> = {};

  for (const key of HOLDING_KEYS) {
    const raw = state[key] as unknown;
    const count = key === 'gold'
      ? ((raw as { sgb?: unknown[]; physical?: unknown[] } | undefined)?.sgb?.length ?? 0)
        + ((raw as { sgb?: unknown[]; physical?: unknown[] } | undefined)?.physical?.length ?? 0)
      : Array.isArray(raw) ? raw.length : Object.keys(raw ?? {}).length;
    const value = breakdown[key as keyof typeof breakdown] ?? 0;
    holdingsSummary[key] = { count, totalRange: bucketBalance(value) };
    if (sendExact) exactHoldings[key] = value;
  }

  const fiTarget = profile.fiTarget ?? 0;
  const monthlyExpenses = profile.monthlyExpenses ?? 0;
  const annualExpenses = monthlyExpenses * 12;
  const assumptions = resolveAssumptions(profile);
  const retirementProjection = projectDefaultRetirement({
    ...breakdown,
    liabilities: valuation.hasUnknownValues ? 0 : liabilities,
    currentAge: age > 0 ? age : 30,
    monthlyExpenses: annualExpenses,
    monthlyContribution: monthlySipContribution,
    taxRate: Math.min(0.99, Math.max(0, (profile.taxSlabRate ?? 0) / 100)),
    dataComplete: !valuation.hasUnknownValues,
    assumptions,
    retirementAge: profile.retirementAge ?? undefined,
    lifeExpectancy: profile.lifeExpectancy ?? undefined,
  });
  const safety = portfolioSafetyReport(state);
  const runway = safety.liquidity.runwayMonths === null
    ? 'unavailable'
    : safety.liquidity.runwayMonths < 6
      ? '<6 months'
      : safety.liquidity.runwayMonths < 12
        ? '6–12 months'
        : '12+ months';

  const context: SanitizedContext = {
    userLabel: 'User',
    ageBand,
    taxSlabRate: profile.taxSlabRate ?? null,
    fiTargetRange: bucketBalance(fiTarget),
    holdingsSummary,
    netWorthRange: bucketBalance(netWorth),
    valuation: {
      coveragePercent: valuation.coveragePercent === null ? null : Number(valuation.coveragePercent.toFixed(1)),
      unpricedHoldings: valuation.unpricedHoldings,
      staleHoldings: valuation.staleHoldings,
      status: valuation.hasUnknownValues ? 'partial' : 'complete',
    },
    retirementProjection: {
      status: retirementProjection.status,
      uncertainty: retirementProjection.uncertainty,
      fireEligibleCorpusRange: bucketBalance(retirementProjection.corpus.netFireEligibleCorpus),
      requiredCorpusRange: retirementProjection.requiredCorpusAtRetirement === null
        ? 'unavailable'
        : bucketBalance(retirementProjection.requiredCorpusAtRetirement),
      shortfallRange: retirementProjection.shortfallAtRetirement === null
        ? 'unavailable'
        : bucketBalance(retirementProjection.shortfallAtRetirement),
    },
    safety: {
      liquidityStatus: safety.liquidity.status,
      runway,
      accessibleValueRange: safety.liquidity.accessibleValue === null
        ? 'unavailable'
        : bucketBalance(safety.liquidity.accessibleValue),
      crashStatus: safety.crash.status,
      driftActions: safety.allocation.status === 'available'
        ? safety.allocation.recommendations.length
        : 'unavailable',
    },
    nifty50: sanitizeNiftyData(state.niftyData, now),
    profileMasked: {
      monthlyExpenses: bucketBalance(annualExpenses),
      fiTarget: bucketBalance(fiTarget),
    },
    deterministicTools: [...ASSISTANT_TOOL_NAMES],
    goalStatuses: ((runAssistantTool(state, 'goals_progress').data.goals as Array<{ status?: string }> | undefined) ?? []).map((g) => g.status ?? 'missing-data'),
    insuranceGap: (() => {
      const d = runAssistantTool(state, 'insurance_gap').data;
      return { termGapRange: bucketBalance(Number(d.termGap ?? 0)), healthGapRange: bucketBalance(Number(d.healthGap ?? 0)) };
    })(),
    tasks: state.assistant?.shareTasks === true
      ? (state.todos ?? []).map((t) => ({ id: t.id, title: t.title, dueDate: t.dueDate ?? null, done: t.done }))
      : [],
    sendExact,
  };

  if (sendExact) {
    context.exact = {
      netWorth,
      fiTarget,
      annualExpenses,
      monthlyExpenses,
      monthlySipContribution,
      holdings: exactHoldings,
    };
  }

  return context;
}

/**
 * Redact a string of PII (emails, uid-like tokens) before display/logging.
 */
export function redactPII(text: string): string {
  return text
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
    .replace(/\buid[:=]\s*\S+/gi, 'uid=[redacted]');
}

export type { HoldingKey };
