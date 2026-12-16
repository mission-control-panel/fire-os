/**
 * Global application state type definitions
 * Defines the complete FireOSState interface and initialization logic
 */

import type { PortfolioProfile, Holdings, DematHoldings, AlphaTrackerDataCollection, SIPFunds, OtherHoldings, Liabilities, FundBucket, RecurringDeposits, GoldHoldings, GovSchemeHolding, RetirementAccount, RealtyHolding } from './portfolio';
import type { CurrencyRateCacheMap, CurrencyRateData, HistoricalSeries, NiftyData, NAVCacheMap } from './api';
import type { SyncMetadata, FirebaseUser } from './firebase';
import { migratePersistedData } from '../lib/portfolioMigrations';
import { DEFAULT_FUND_BUCKETS } from '../lib/fundMatcher';
import { createTransactionLedger, type TransactionLedger } from '../lib/transaction-ledger';
import { z } from 'zod';

// Firebase User type - Firebase authenticated user or null
export type FirebaseUserType = FirebaseUser | null;

/** Cached market history series keyed by `nifty`, `nav:<schemeCode>`, or `<key>|<start>|<end>` for ranged requests. */
export type MarketHistoryCacheMap = Record<string, HistoricalSeries>;

/**
 * Maximum age of a cached history series before it is served as `stale`.
 * Market history (Nifty levels, fund NAVs) updates at most daily, so the
 * history TTL matches the 24-hour currency-rate spot cache.
 */
export const HISTORY_CACHE_TTL = 24 * 60 * 60 * 1000;

/**
 * Maximum number of cached history series persisted per scope. Bounds key
 * growth from per-range requests; older series are evicted first.
 */
export const HISTORY_CACHE_MAX_ENTRIES = 8;

/**
 * Serialized byte budget for the `marketHistory` persistence section.
 * 256 KiB keeps the local state payload well below the documented 750 KB
 * ceiling in docs/README.md even in the worst case; the cloud envelope
 * excludes market history entirely.
 */
export const HISTORY_CACHE_MAX_BYTES = 256 * 1024;

export interface EsopVestingItem {
  date: string;
  shares: number;
}

/** Category of a planning goal. Kept open-ended via `custom`. */
export type GoalKind = 'fi' | 'home' | 'education' | 'marriage' | 'vehicle' | 'custom';

/** Inflation assumption for a goal: a named index or an explicit annual percentage. */
export type GoalInflation = 'cpi' | 'education' | 'medical' | number;

export type GoalRiskBucket = 'low' | 'medium' | 'high';

export type InsurancePolicyKind = 'term' | 'health' | 'vehicle';
export type InsuranceOwnerType = 'employer' | 'personal';

/** User-entered policy metadata; legacy summary fields remain supported. */
export interface InsurancePolicy {
  id: string;
  kind: InsurancePolicyKind;
  ownerType: InsuranceOwnerType;
  provider: string;
  coverAmount: number;
  annualPremium: number;
  expiryDate: string;
  deductible: number;
  topUpCover: number;
  dependents: number;
  waitingPeriodMonths: number;
  exclusions: string;
}

/** A user-defined planning goal (target, funding progress, and assumptions). */
export interface Goal {
  id: string;
  name: string;
  kind: GoalKind;
  /** Target amount expressed in today's rupees. */
  targetToday: number;
  /** Target date in `YYYY-MM` format. */
  targetDate: string;
  inflation: GoalInflation;
  linkedAssetIds: string[];
  /** Corpus saved towards this goal so far, in rupees. */
  currentAmount: number;
  monthlyContribution?: number;
  priority: number;
  riskBucket: GoalRiskBucket;
}

/** A user task with an optional due date; due open tasks feed the Reminders hub. */
export interface TodoItem {
  id: string;
  title: string;
  /** Due date in `YYYY-MM-DD` format; absent means no reminder date. */
  dueDate?: string;
  note?: string;
  done: boolean;
  createdAt: string;
}

/** What kind of milestone a liquidation rule reacts to. */
export type LiquidationRuleKind = 'marriage' | 'childBirth' | 'jobChange' | 'goal' | 'holdingPeriod' | 'custom';

/** A general ESOP liquidation rule, replacing the old fixed trigger enum. */
export interface LiquidationRule {
  id: string;
  kind: LiquidationRuleKind;
  label: string;
  active: boolean;
  /** Set for `goal` rules to name the goal the proceeds fund. */
  goalId?: string;
  /** Optional cap on how much of the net proceeds this rule allocates. */
  allocateAmount?: number;
  note?: string;
}

export interface EsopHolding {
  name: string;
  symbol: string;
  quantity: number;
  currency: string;
}

/** Employee-equity instrument tracked separately from legacy aggregate holdings. */
export type EquityInstrumentKind = 'esop' | 'rsu' | 'espp' | 'acquired';

/** Optional ShareSave/ESPP salary-percentage + dividend inputs on a grant. */
export interface GrantSharePlan {
  /** Share of salary directed to the plan, percent 0–100. */
  salaryPercent?: number;
  /** Expected annual dividend per share in the grant currency. */
  dividendPerShare?: number;
  dividendCurrency?: string;
}

export interface EquityGrant {
  id: string;
  kind: EquityInstrumentKind;
  symbol: string;
  currency: string;
  grantedQuantity: number;
  vestedQuantity: number;
  exercisedQuantity: number;
  soldQuantity: number;
  strikePrice: number;
  fairMarketValue: number;
  valuationAsOf?: string;
  fxToInr?: number;
  fxAsOf?: string;
  taxRate?: number;
  grantDate?: string;
  vestingDate?: string;
  sharePlan?: GrantSharePlan;
}

/**
 * A user-defined fund watchdog rule: a named holding plus optional thresholds to
 * watch. All thresholds are optional; a rule with none set never fires.
 */
export interface FundWatchdogRule {
  id: string;
  label: string;
  /** Alert when the fund's assets-under-management exceeds this (rupees). */
  aumLimit?: number;
  /** Latest known AUM for this fund (rupees). */
  currentAum?: number;
  /** Alert when redemption has been blocked longer than this many days. */
  blockThresholdDays?: number;
  /** Current consecutive blocked-redemption days. */
  blockedDays?: number;
  /** Alert when the fund's manager has changed. */
  managerExited?: boolean;
}

export interface EsopDetails {
  shares: number;
  holdings?: EsopHolding[];
  grantPrice: number;
  liquidationShares?: number;
  vestingFmv?: number;
  currentPrice?: number;
  slabRate?: number;
  vestingSchedule: EsopVestingItem[];
  /**
   * Holding period (years) for the long-term-capital-gains milestone, measured
   * from the earliest vesting date. Defaults to 5. Replaces the old hard-coded
   * product milestone year.
   */
  holdingPeriodYears?: number;
  /** Detailed grants are optional so existing aggregate ESOP records remain valid. */
  grants?: EquityGrant[];
}

export type CasStatementKind = 'SUMMARY' | 'DETAILED' | 'UNKNOWN';

/** Metadata-only CAS import record. Never holds the PDF, its password, or investor PII. */
export interface CasImportRecord {
  id: string;
  source: 'MFCENTRAL' | 'MANUAL';
  kind: CasStatementKind;
  asOnDate: string;
  importedAt: string;
  parserVersion: string;
  fileSha256?: string;
  fileSize: number;
  holdingCount: number;
  transactionCount: number;
  added: number;
  updated: number;
  untouched: number;
  status: 'COMPLETED';
}

export const MAX_CAS_IMPORTS = 20;

/** Complete global application state */
export interface FireOSState {
  // User Profile
  profile: PortfolioProfile;

  // Holdings by type
  mf: SIPFunds; // Mutual funds (with SIP structure)
  fd: Holdings; // Fixed deposits
  epf: Holdings; // EPF balances
  sip: SIPFunds; // SIP investments (with cost basis + XIRR structure)
  esop: Holdings; // ESOP stocks
  bonds: Holdings; // Bonds
  otherHoldings: OtherHoldings; // User-defined holdings
  liabilities: Liabilities;
  demat: DematHoldings; // Demat stock holdings
  /** Recurring deposits keyed by stable form key. */
  rd: RecurringDeposits;
  /** SGB tranches + physical gold. */
  gold: GoldHoldings;
  /** Post-office schemes (PPF/SSY/NSC/MIS). */
  govSchemes: GovSchemeHolding[];
  /** EPF/VPF/NPS accounts with contribution inputs. */
  retirementAccounts: RetirementAccount[];
  /** Real-estate holdings valued manually. */
  realty: RealtyHolding[];
  /** Monthly budget targets by expense category (planned vs actual). */
  budgets: Record<string, number>;
  /** User expense categories beyond the built-in defaults. */
  expenseCategories: string[];

  // API Cache and Live Data
  nav: NAVCacheMap; // Cached NAV values for mutual funds
  niftyHigh: number; // Nifty 52-week high (or current level as fallback)
  niftyData?: NiftyData; // Complete Nifty data with timestamp
  currencyRates: CurrencyRateCacheMap;
  /**
   * Bounded market history cache (Nifty/NAV series). Persisted locally only;
   * excluded from the Firestore envelope and capped by HISTORY_CACHE_MAX_*.
   */
  marketHistory?: MarketHistoryCacheMap;
  /** @deprecated Read legacy data only; new writes use currencyRates. */
  eurInr?: number;
  /** @deprecated Read legacy data only; new writes use currencyRates. */
  eurInrData?: CurrencyRateData;

  // Alpha Tracking
  alphaTrackerData: AlphaTrackerDataCollection; // Fund vs benchmark returns

  // Planning goals (general, user-defined)
  goals: Goal[];

  // User-owned fund buckets: labels + target allocation per asset class.
  fundBuckets: FundBucket[];

  // Fund watchdog rules (user-defined; each rule is self-contained)
  watchdogRules: FundWatchdogRule[];

  // Auth
  currentUser: FirebaseUserType;
  _lastSavedAt: string; // ISO timestamp of last save

// SWP & Tax Engine (v3.0)
   swpSchedule: {
     enabled: boolean;
     startDate: string;
     monthlyAmount: number;
     rate: number;
     autoExecute: boolean;
   };
  taxCalendar: {
    lastLTCGHarvestDate: string;
    lastHarvestedAmount: number;
    harvestTarget: number;
    epfAnnualContribution?: number;
  };
  expenses: Array<{
    date: string;
    category: string;
    amount: number;
    linkedToSWP: boolean;
    idempotencyKey?: string;
  }>;
  /** Versioned append-only transaction ledger; legacy portfolios start empty. */
  transactionLedger: TransactionLedger;

  // Plan Tab (v3.1)
  netWorthHistory: Array<{ date: string; value: number }>;
  completedActions: Record<string, { completedAt: string }>;
  achievedMilestones: string[];

  // Insurance Coverage (v3.1)
  insurance: {
    termLife: { currentCover: number; annualPremium: number; expiryDate: string; provider: string };
    health: { currentCover: number; annualPremium: number; familySize: number; provider: string; expiryDate?: string };
    vehicle: { covered: boolean; annualPremium: number };
    policies?: InsurancePolicy[];
  };

  // Sync metadata (internal use)
  _syncMetadata?: SyncMetadata;

  // ESOP Details
  esopDetails: EsopDetails;

  // General ESOP liquidation rules (replaces the old fixed trigger enum)
  liquidationRules: LiquidationRule[];

  // Assistant preferences
  assistant: {
    /**
     * Opt-in to transmit exact portfolio figures (net worth, FI target,
     * expenses, per-asset totals) to the Assistant. Defaults to false, so
     * only range buckets are sent unless the user turns this on.
     */
    sendExactFigures: boolean;
    /**
     * Opt-in to include task titles (never notes) in the Assistant context so
     * it can manage the task list. Defaults to false.
     */
    shareTasks: boolean;
  };
  /** Bounded CAS import history (metadata only; newest first). */
  casImports: CasImportRecord[];

  // User tasks (Plan > My tasks); Assistant-manageable via proposals
  todos: TodoItem[];
}

/**
 * Zod adapters replacing three valibot behaviours the persisted-portfolio schema
 * depends on.
 */

/**
 * Accepts an absent key but rejects a key present with an explicit `undefined`.
 *
 * This was `v.exactOptional()`. Plain `z.optional()` accepts both, which would
 * silently widen what the loader accepts. `src/types/state.test.ts` pins this:
 * `{ eurInr: undefined }` must be rejected while `{}` must be accepted.
 */
function exactOptional<T extends z.ZodTypeAny>(schema: T) {
  return schema.optional().refine((value) => value !== undefined, {
    message: 'Explicitly undefined is not allowed for persisted values.',
  });
}

/** Caps the entry count of a record schema. Replaces `v.pipe(v.record(...), v.maxEntries(n))`. */
function maxEntries<T extends z.ZodTypeAny>(schema: T, max: number) {
  return schema.refine((value) => Object.keys(value as object).length <= max, {
    message: `Expected at most ${max} entries.`,
  });
}

const isValid = (schema: z.ZodTypeAny, value: unknown): boolean =>
  schema.safeParse(value).success;

/**
 * Merge two bucket lists by id: keeps `base` order and every base bucket (so the
 * full default vocabulary survives), with `incoming` overrides winning.
 */
const DEFAULT_BUCKET_TARGETS: Record<string, number> = {
  'large-cap': 40,
  'mid-cap': 20,
  'small-cap': 15,
  gold: 10,
  other: 15,
};

function mergeBucketsById(base: FundBucket[], incoming?: FundBucket[]): FundBucket[] {
  if (!incoming?.length) return base;
  const byId = new Map(base.map((bucket) => [bucket.id, bucket]));
  for (const bucket of incoming) byId.set(bucket.id, { ...(byId.get(bucket.id) ?? bucket), ...bucket });
  const merged = Array.from(byId.values());
  // All-zero targets = never customized (legacy default): seed sane defaults
  // so allocation drift is available instead of permanently unavailable.
  if (merged.every((bucket) => bucket.targetPercent === 0)) {
    return merged.map((bucket) => ({
      ...bucket,
      targetPercent: DEFAULT_BUCKET_TARGETS[bucket.id] ?? bucket.targetPercent,
    }));
  }
  return merged;
}

/** Top-level keys accepted in persisted portfolio data (allowlist). */
export const PERSISTED_STATE_KEYS = [
  'profile', 'mf', 'fd', 'epf', 'sip', 'esop', 'bonds', 'otherHoldings', 'liabilities', 'demat', 'nav',
  'niftyHigh', 'niftyData', 'currencyRates', 'marketHistory', 'eurInr', 'eurInrData', 'alphaTrackerData',
  'goals',
  'fundBuckets',
  'watchdogRules', 'swpSchedule', 'taxCalendar', 'expenses', 'transactionLedger', 'netWorthHistory',
  'completedActions', 'achievedMilestones', 'insurance', 'esopDetails', 'liquidationRules', 'assistant', 'casImports', 'todos',
  'rd', 'gold', 'govSchemes', 'retirementAccounts', 'realty', 'budgets', 'expenseCategories',
] as const;

const finiteNumberSchema = z.number();
const equityNumberSchema = finiteNumberSchema.min(0).max(1_000_000_000_000);
const safeIntegerSchema = z.number().refine(Number.isSafeInteger, { message: 'Expected a safe integer.' });
const ledgerDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => Number.isFinite(Date.parse(`${value}T00:00:00Z`)));
const timestampSchema = z.string().refine((value) => Number.isFinite(Date.parse(value)));
const statusSchema = z.enum(['live', 'cache-fresh', 'stale', 'manual']);
const legacyNiftyStatusSchema = z.enum(['live', 'cache-fresh', 'manual']);
const profileSchema = z.strictObject({
  name: z.string(), dateOfBirth: z.string().optional(), age: finiteNumberSchema,
  taxSlabRate: finiteNumberSchema.optional(), annualExpenses: finiteNumberSchema,
  fiTarget: finiteNumberSchema, monthlyIncome: finiteNumberSchema,
  notificationsEnabled: exactOptional(z.boolean()),
  assumptions: exactOptional(z.strictObject({
    expectedReturn: exactOptional(finiteNumberSchema.min(-0.5).max(1)),
    inflation: exactOptional(finiteNumberSchema.min(-0.5).max(1)),
    withdrawalRate: exactOptional(finiteNumberSchema.min(0.001).max(1)),
    sipStepUp: exactOptional(finiteNumberSchema.min(-0.5).max(1)),
  })),
});
const dateOnlySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => Number.isFinite(Date.parse(`${value}T00:00:00Z`)));
const holdingMapSchema = z.record(z.string(), z.strictObject({
  amount: finiteNumberSchema,
  currency: z.string(),
  earlyRedemptionPenaltyRate: exactOptional(finiteNumberSchema.min(0).max(1)),
  bank: exactOptional(z.string().max(100)),
  ratePercent: exactOptional(finiteNumberSchema.min(0).max(100)),
  maturityDate: exactOptional(dateOnlySchema),
  startDate: exactOptional(dateOnlySchema),
  compoundingPerYear: exactOptional(finiteNumberSchema.min(0).max(365)),
}));
const rdMapSchema = maxEntries(z.record(z.string(), z.strictObject({
  bank: z.string().max(100),
  monthlyAmount: finiteNumberSchema.min(0),
  ratePercent: finiteNumberSchema.min(0).max(100),
  startDate: dateOnlySchema,
  maturityDate: dateOnlySchema,
  monthsPaid: exactOptional(finiteNumberSchema.min(0).max(1200)),
})), 50);
const goldSchema = z.strictObject({
  sgb: z.array(z.strictObject({
    tranche: z.string().min(1).max(100),
    grams: finiteNumberSchema.min(0),
    purchasePricePerGram: finiteNumberSchema.min(0),
    issueDate: dateOnlySchema,
    maturityDate: dateOnlySchema,
  })).max(50),
  physical: z.array(z.strictObject({
    kind: z.enum(['coin', 'bar', 'jewellery', 'other']),
    grams: finiteNumberSchema.min(0),
    purityKarat: finiteNumberSchema.min(0).max(24),
    purchasePrice: exactOptional(finiteNumberSchema.min(0)),
    storageLocation: exactOptional(z.string().max(200)),
    photoUrl: exactOptional(z.string().max(2000)),
    label: exactOptional(z.string().max(200)),
  })).max(100),
});
const govSchemeSchema = z.strictObject({
  scheme: z.enum(['PPF', 'SSY', 'NSC', 'MIS', 'other']),
  balance: finiteNumberSchema.min(0),
  ratePercent: exactOptional(finiteNumberSchema.min(0).max(100)),
  startDate: exactOptional(dateOnlySchema),
  maturityDate: exactOptional(dateOnlySchema),
  annualDeposit: exactOptional(finiteNumberSchema.min(0)),
});
const retirementAccountSchema = z.strictObject({
  kind: z.enum(['EPF', 'VPF', 'NPS', 'other']),
  label: z.string().min(1).max(200),
  balance: finiteNumberSchema.min(0),
  monthlyContribution: exactOptional(finiteNumberSchema.min(0)),
  ratePercent: exactOptional(finiteNumberSchema.min(0).max(100)),
  startDate: exactOptional(dateOnlySchema),
});
const realtySchema = z.strictObject({
  name: z.string().min(1).max(200),
  kind: z.enum(['plot', 'flat', 'house', 'commercial', 'farmland', 'other']),
  purchasePrice: finiteNumberSchema.min(0),
  purchaseDate: exactOptional(dateOnlySchema),
  currentValue: finiteNumberSchema.min(0),
  city: exactOptional(z.string().max(100)),
});
const otherHoldingMapSchema = z.record(z.string(), z.strictObject({
  name: z.string().min(1).refine((name) => name.trim().length > 0 && name.length <= 200),
  amount: finiteNumberSchema.min(0),
  annualReturn: finiteNumberSchema.min(0).max(100),
}));
const sipMapSchema = z.record(z.string(), z.strictObject({
  name: z.string(), schemeCode: z.string().optional(), bucketId: exactOptional(z.string().max(64)),
  units: finiteNumberSchema,
  startDate: z.string(), monthlyAmount: finiteNumberSchema, costBasis: finiteNumberSchema.optional(),
}));
const dematMapSchema = z.record(z.string(), z.strictObject({
  isin: z.string(), quantity: finiteNumberSchema, currentValue: finiteNumberSchema, name: z.string(),
}));
const navMapSchema = z.record(z.string(), z.strictObject({
  schemeCode: z.string(), nav: finiteNumberSchema, timestamp: timestampSchema, ttl: finiteNumberSchema,
  source: exactOptional(z.string()), status: exactOptional(statusSchema),
}));
const currencyRateSchema = z.strictObject({
  rate: finiteNumberSchema, timestamp: timestampSchema, sourceCurrency: exactOptional(z.string()),
  targetCurrency: exactOptional(z.string()), source: exactOptional(z.string()), status: exactOptional(statusSchema),
});
const historicalPointSchema = z.strictObject({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => Number.isFinite(Date.parse(value))),
  value: finiteNumberSchema.positive(),
});
const historicalSeriesSchema = z.strictObject({
  points: z.array(historicalPointSchema),
  source: z.string(),
  fetchedAt: timestampSchema,
  status: statusSchema,
});
const marketHistorySchema = maxEntries(
  z.record(z.string(), historicalSeriesSchema),
  HISTORY_CACHE_MAX_ENTRIES,
);
const goalKindSchema = z.enum(['fi', 'home', 'education', 'marriage', 'vehicle', 'custom']);
const goalSchema = z.strictObject({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(200),
  kind: goalKindSchema,
  targetToday: finiteNumberSchema.min(0),
  targetDate: z.string().max(7),
  inflation: z.union([z.enum(['cpi', 'education', 'medical']), finiteNumberSchema.min(0)]),
  linkedAssetIds: z.array(z.string().max(64)).max(50),
  currentAmount: finiteNumberSchema.min(0),
  monthlyContribution: exactOptional(finiteNumberSchema.min(0)),
  priority: finiteNumberSchema,
  riskBucket: z.enum(['low', 'medium', 'high']),
});
const todoSchema = z.strictObject({
  id: z.string().min(1).max(64),
  title: z.string().min(1).refine((title) => title.trim().length > 0 && title.length <= 200),
  dueDate: exactOptional(dateOnlySchema),
  note: exactOptional(z.string().max(500)),
  done: z.boolean(),
  createdAt: timestampSchema,
});
const liquidationRuleSchema = z.strictObject({
  id: z.string().min(1).max(64),
  kind: z.enum(['marriage', 'childBirth', 'jobChange', 'goal', 'holdingPeriod', 'custom']),
  label: z.string().min(1).max(200),
  active: z.boolean(),
  goalId: exactOptional(z.string().max(64)),
  allocateAmount: exactOptional(finiteNumberSchema.min(0)),
  note: exactOptional(z.string().max(500)),
});
const fundBucketSchema = z.strictObject({
  id: z.enum(['large-cap', 'mid-cap', 'small-cap', 'gold', 'other']),
  label: z.string().min(1).max(40),
  targetPercent: finiteNumberSchema.min(0).max(100),
});
const fundWatchdogRuleSchema = z.strictObject({
  id: z.string().min(1).max(64),
  label: z.string().min(1).max(200),
  aumLimit: exactOptional(finiteNumberSchema.min(0)),
  currentAum: exactOptional(finiteNumberSchema.min(0)),
  blockThresholdDays: exactOptional(finiteNumberSchema.min(0)),
  blockedDays: exactOptional(finiteNumberSchema.min(0)),
  managerExited: exactOptional(z.boolean()),
});
const persistedPortfolioShape = {
  profile: exactOptional(profileSchema), mf: exactOptional(sipMapSchema), fd: exactOptional(holdingMapSchema),
  epf: exactOptional(holdingMapSchema), sip: exactOptional(sipMapSchema), esop: exactOptional(holdingMapSchema),
  bonds: exactOptional(holdingMapSchema), otherHoldings: exactOptional(otherHoldingMapSchema),
  liabilities: exactOptional(maxEntries(z.record(z.string(), z.strictObject({
    name: z.string().max(100), amount: finiteNumberSchema.min(0),
    principal: exactOptional(finiteNumberSchema.min(0)),
    annualRatePercent: exactOptional(finiteNumberSchema.min(0).max(100)),
    emiAmount: exactOptional(finiteNumberSchema.min(0)),
    tenureMonths: exactOptional(finiteNumberSchema.min(0).max(1200)),
    startDate: exactOptional(dateOnlySchema),
    dueDay: exactOptional(finiteNumberSchema.min(1).max(28)),
  })), 50)),
  rd: exactOptional(rdMapSchema),
  gold: exactOptional(goldSchema),
  govSchemes: exactOptional(z.array(govSchemeSchema).max(50)),
  retirementAccounts: exactOptional(z.array(retirementAccountSchema).max(50)),
  realty: exactOptional(z.array(realtySchema).max(50)),
  budgets: exactOptional(maxEntries(z.record(z.string().max(100), finiteNumberSchema.min(0)), 50)),
  expenseCategories: exactOptional(z.array(z.string().min(1).max(100)).max(50)),
  demat: exactOptional(dematMapSchema), nav: exactOptional(navMapSchema), niftyHigh: exactOptional(finiteNumberSchema),
  niftyData: exactOptional(z.strictObject({
    level: finiteNumberSchema, high52w: finiteNumberSchema, timestamp: timestampSchema, source: z.string(),
    status: exactOptional(legacyNiftyStatusSchema),
  })),
  currencyRates: exactOptional(z.record(z.string(), currencyRateSchema)),
  marketHistory: exactOptional(marketHistorySchema),
  eurInr: exactOptional(finiteNumberSchema),
  eurInrData: exactOptional(currencyRateSchema),
  alphaTrackerData: exactOptional(z.record(z.string(), z.strictObject({
    fund: z.string(), benchmark: z.string(), year: finiteNumberSchema, return: finiteNumberSchema, benchmarkReturn: finiteNumberSchema,
  }))),
  goals: exactOptional(z.array(goalSchema).max(50)),
  fundBuckets: exactOptional(z.array(fundBucketSchema).max(10)),
  watchdogRules: exactOptional(z.array(fundWatchdogRuleSchema).max(50)),
  swpSchedule: exactOptional(z.strictObject({ enabled: z.boolean(), startDate: z.string(), monthlyAmount: finiteNumberSchema, rate: finiteNumberSchema, autoExecute: z.boolean().default(false) })),
  taxCalendar: exactOptional(z.strictObject({ lastLTCGHarvestDate: z.string(), lastHarvestedAmount: finiteNumberSchema, harvestTarget: finiteNumberSchema, epfAnnualContribution: exactOptional(finiteNumberSchema.min(0)) })),
  expenses: exactOptional(z.array(z.strictObject({ date: z.string(), category: z.string(), amount: finiteNumberSchema, linkedToSWP: z.boolean(), idempotencyKey: z.string().optional() }))),
  transactionLedger: exactOptional(z.strictObject({
    schemaVersion: z.literal(1), revision: z.number().int().nonnegative(),
    accounts: z.record(z.string().max(100), z.strictObject({ id: z.string().max(100), name: z.string().max(200), currency: z.string().max(10) })),
    instruments: z.record(z.string().max(100), z.strictObject({ id: z.string().max(100), name: z.string().max(200), assetClass: z.string().max(50), currency: z.string().max(10) })),
    transactions: z.array(z.strictObject({
      id: z.string().max(150), dedupKey: z.string().max(500), date: ledgerDateSchema,
      type: z.enum(['purchase', 'sale', 'transfer_in', 'transfer_out', 'dividend', 'interest', 'fee', 'split', 'opening_balance']),
      accountId: z.string().max(100), instrumentId: z.string().max(100).optional(), linkedTransactionId: z.string().max(150).optional(),
      amountPaise: safeIntegerSchema.nonnegative(), quantityMicros: safeIntegerSchema.nonnegative().optional(),
      costProvenance: z.enum(['exact', 'estimated', 'unknown']), note: z.string().max(1000).optional(),
      splitRatioNumerator: safeIntegerSchema.positive().optional(), splitRatioDenominator: safeIntegerSchema.positive().optional(),
    })).max(10_000),
    lots: z.array(z.strictObject({
      id: z.string().max(150), transactionId: z.string().max(150), accountId: z.string().max(100), instrumentId: z.string().max(100), acquiredDate: ledgerDateSchema,
      quantityMicros: safeIntegerSchema.nonnegative(), costPaise: safeIntegerSchema.nonnegative(), costProvenance: z.enum(['exact', 'estimated', 'unknown']),
    })).max(10_000),
    liabilities: z.array(z.strictObject({ id: z.string().max(100), name: z.string().max(200), balancePaise: safeIntegerSchema.nonnegative(), currency: z.string().max(10) })).max(50),
  })),
  netWorthHistory: exactOptional(z.array(z.strictObject({ date: z.string(), value: finiteNumberSchema }))),
  completedActions: exactOptional(z.record(z.string(), z.strictObject({ completedAt: timestampSchema }))),
  achievedMilestones: exactOptional(z.array(z.string())),
  insurance: exactOptional(z.strictObject({
    termLife: z.strictObject({ currentCover: finiteNumberSchema, annualPremium: finiteNumberSchema, expiryDate: z.string(), provider: z.string() }),
    health: z.strictObject({ currentCover: finiteNumberSchema, annualPremium: finiteNumberSchema, familySize: finiteNumberSchema, provider: z.string(), expiryDate: z.string().optional() }),
    vehicle: z.strictObject({ covered: z.boolean(), annualPremium: finiteNumberSchema }),
    policies: z.array(z.strictObject({
      id: z.string().max(150), kind: z.enum(['term', 'health', 'vehicle']), ownerType: z.enum(['employer', 'personal']),
      provider: z.string().max(200), coverAmount: finiteNumberSchema.nonnegative(), annualPremium: finiteNumberSchema.nonnegative(),
      expiryDate: z.string(), deductible: finiteNumberSchema.nonnegative(), topUpCover: finiteNumberSchema.nonnegative(),
      dependents: finiteNumberSchema.nonnegative(), waitingPeriodMonths: finiteNumberSchema.nonnegative(), exclusions: z.string().max(2000),
    })).max(50).optional(),
  })),
  esopDetails: exactOptional(z.strictObject({
    shares: finiteNumberSchema,
    holdings: z.array(z.strictObject({ name: z.string(), symbol: z.string(), quantity: finiteNumberSchema, currency: z.string() })).max(20).optional(),
    grantPrice: finiteNumberSchema, liquidationShares: finiteNumberSchema.optional(), vestingFmv: finiteNumberSchema.optional(),
    currentPrice: finiteNumberSchema.optional(), slabRate: finiteNumberSchema.optional(),
    vestingSchedule: z.array(z.strictObject({ date: z.string(), shares: finiteNumberSchema })),
    holdingPeriodYears: finiteNumberSchema.min(0).max(50).optional(),
    grants: z.array(z.strictObject({
      id: z.string().min(1).max(100), kind: z.enum(['esop', 'rsu', 'espp', 'acquired']),
      symbol: z.string().max(30), currency: z.string().max(10),
      grantedQuantity: equityNumberSchema, vestedQuantity: equityNumberSchema,
      exercisedQuantity: equityNumberSchema, soldQuantity: equityNumberSchema,
      strikePrice: equityNumberSchema, fairMarketValue: equityNumberSchema,
      valuationAsOf: z.string().optional(), fxToInr: equityNumberSchema.positive().optional(),
      fxAsOf: z.string().optional(), taxRate: finiteNumberSchema.min(0).max(1).optional(),
      grantDate: z.string().optional(), vestingDate: z.string().optional(),
      sharePlan: z.strictObject({
        salaryPercent: finiteNumberSchema.min(0).max(100).optional(),
        dividendPerShare: finiteNumberSchema.min(0).optional(),
        dividendCurrency: z.string().max(10).optional(),
      }).optional(),
    })).max(1).refine((grants) => new Set(grants.map((grant) => grant.id)).size === grants.length, {
      message: 'Employee-equity grant IDs must be unique.',
    }).optional(),
  })),
  liquidationRules: exactOptional(z.array(liquidationRuleSchema).max(50)),
  assistant: exactOptional(z.strictObject({ sendExactFigures: z.boolean(), shareTasks: exactOptional(z.boolean()) })),
  casImports: exactOptional(z.array(z.strictObject({
    id: z.string().min(1).max(100), source: z.enum(['MFCENTRAL', 'MANUAL']), kind: z.enum(['SUMMARY', 'DETAILED', 'UNKNOWN']),
    asOnDate: z.string().max(10), importedAt: timestampSchema, parserVersion: z.string().min(1).max(40),
    fileSha256: exactOptional(z.string().max(64)), fileSize: finiteNumberSchema.min(0),
    holdingCount: z.number().int().min(0), transactionCount: z.number().int().min(0),
    added: z.number().int().min(0), updated: z.number().int().min(0), untouched: z.number().int().min(0),
    status: z.literal('COMPLETED'),
  })).max(MAX_CAS_IMPORTS)),
  todos: exactOptional(z.array(todoSchema).max(100).refine(
    (todos) => new Set(todos.map((todo) => todo.id)).size === todos.length,
    { message: 'Task ids must be unique.' },
  )),
};

/** Exact allowlisted persisted shape; omitted sections remain valid for legacy data. */
export const persistedPortfolioSchema = z.strictObject(persistedPortfolioShape);
export type PersistedPortfolioData = z.infer<typeof persistedPortfolioSchema>;

/** Validate the shared persisted payload used by localStorage and Firestore. */
export function isPersistedPortfolioData(value: unknown): value is Partial<FireOSState> {
  return isValid(persistedPortfolioSchema, value);
}

/** Validate a single cached history series before it enters memory or persistence. */
export function isValidHistoricalSeries(value: unknown): value is HistoricalSeries {
  return isValid(historicalSeriesSchema, value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(value).every((key) => allowed.includes(key));
}

function isTimestamp(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

/**
 * Remove an invalid market history section before full validation so a
 * corrupted cache can never discard the rest of the portfolio payload.
 */
function dropMalformedMarketHistory(value: unknown): unknown {
  if (!isRecord(value) || !('marketHistory' in value)) return value;
  if (isValid(marketHistorySchema, value.marketHistory)) return value;
  const cleaned = { ...value };
  delete cleaned.marketHistory;
  return cleaned;
}

/**
 * Attach market history as a non-enumerable state field.
 *
 * Market history is a local-only cache: Firestore rules reject unknown data
 * fields on the portfolio document, so every JSON representation of state
 * (envelope clones, sessionStorage snapshots, backups, assistant context)
 * must exclude it. Property access (`state.marketHistory`) works normally.
 */
function defineMarketHistory(state: FireOSState, value: MarketHistoryCacheMap): FireOSState {
  Object.defineProperty(state, 'marketHistory', {
    value,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  return state;
}

/**
 * Copy persisted state onto a live state object.
 *
 * Object.assign copies only own enumerable properties, and marketHistory is
 * non-enumerable, so the history handoff must be explicit — otherwise the
 * target keeps its empty default, `initAPIModule()` hydrates an empty cache,
 * and the next save erases the persisted history.
 */
export function applyPersistedState(target: FireOSState, source: FireOSState): FireOSState {
  Object.assign(target, source);
  return defineMarketHistory(target, source.marketHistory ?? {});
}

/**
 * Initialize a new FireOSState object with sensible defaults
 * @returns A fresh FireOSState with empty collections and default values
 */
export function initializeState(): FireOSState {
  const state: FireOSState = {
    // Profile with zero defaults
    profile: {
      name: '',
      dateOfBirth: '',
      age: 0,
      annualExpenses: 0,
      fiTarget: 0,
      monthlyIncome: 0,
      taxSlabRate: 30,
    },

    // Empty holdings
    mf: {},
    fd: {},
    epf: {},
    sip: {},
    esop: {},
    bonds: {},
    otherHoldings: {},
    liabilities: {},
    demat: {},
    rd: {},
    gold: { sgb: [], physical: [] },
    govSchemes: [],
    retirementAccounts: [],
    realty: [],
    budgets: {},
    expenseCategories: [],

    // API cache and defaults
    nav: {},
    niftyHigh: 0,
    currencyRates: {},

    // Tracking
    alphaTrackerData: {},

    // Planning goals (general, user-defined)
    goals: [],

    // User-owned fund buckets. Targets seed to a sane default allocation so
    // drift analysis works out of the box; all-zero persisted targets (never
    // customized) re-seed at the normalize boundary below.
    fundBuckets: DEFAULT_FUND_BUCKETS.map((bucket) => ({
      ...bucket,
      targetPercent: DEFAULT_BUCKET_TARGETS[bucket.id] ?? bucket.targetPercent,
    })),

    // Fund watchdog rules (none by default)
    watchdogRules: [],

    // Auth
    currentUser: null,
    _lastSavedAt: new Date().toISOString(),

     // SWP & Tax Engine (v3.0)
     swpSchedule: {
       enabled: false,
       startDate: '',
       monthlyAmount: 0,
       rate: 0.03,
       autoExecute: false,
     },
    taxCalendar: {
      lastLTCGHarvestDate: '',
      lastHarvestedAmount: 0,
      harvestTarget: 0,
    },
    expenses: [],
    transactionLedger: createTransactionLedger(),

    // Plan Tab (v3.1)
    netWorthHistory: [],
    completedActions: {},
    achievedMilestones: [],

    // Insurance Coverage (v3.1)
    insurance: {
      termLife: { currentCover: 0, annualPremium: 0, expiryDate: '', provider: '' },
      health: { currentCover: 0, annualPremium: 0, familySize: 1, provider: '', expiryDate: '' },
      vehicle: { covered: false, annualPremium: 0 },
      policies: [],
    },

    // Sync metadata
    _syncMetadata: {
      lastSavedAt: new Date().toISOString(),
      isDirty: false,
    },

    // ESOP details
    esopDetails: {
      shares: 0,
      holdings: [],
      grantPrice: 0,
      liquidationShares: 0,
      vestingFmv: 0,
      slabRate: 30,
      vestingSchedule: [],
      grants: [],
    },

    // General ESOP liquidation rules (default milestone vocabulary)
    liquidationRules: [
      { id: 'marriage', kind: 'marriage', label: 'Marriage Plan', active: false },
      { id: 'childBirth', kind: 'childBirth', label: 'Child Birth', active: false },
      { id: 'jobChange', kind: 'jobChange', label: 'Employment Change', active: false },
    ],

    // Assistant preferences (opt-in; off by default)
    assistant: { sendExactFigures: false, shareTasks: false },
    casImports: [],
    todos: [],
  };
  return defineMarketHistory(state, {});
}

/**
 * Convert stray percent fields written by an early React Profile port
 * (`profile.assumptionInflation` etc.) into the canonical fraction assumptions,
 * so such payloads pass the strict profile schema instead of being rejected.
 */
function convertLegacyAssumptionFields(value: unknown): unknown {
  if (!isRecord(value) || !isRecord(value.profile)) return value;
  const profile = { ...value.profile } as Record<string, unknown>;
  const ranges: Record<string, { canonical: string; min: number; max: number }> = {
    assumptionReturn: { canonical: 'expectedReturn', min: -0.5, max: 1 },
    assumptionInflation: { canonical: 'inflation', min: -0.5, max: 1 },
    assumptionWithdrawal: { canonical: 'withdrawalRate', min: 0.001, max: 1 },
    assumptionStepUp: { canonical: 'sipStepUp', min: -0.5, max: 1 },
  };
  const assumptions: Record<string, unknown> = isRecord(profile.assumptions) ? { ...profile.assumptions } : {};
  let changed = false;
  for (const [stray, { canonical, min, max }] of Object.entries(ranges)) {
    if (!(stray in profile)) continue;
    const raw = profile[stray];
    delete profile[stray];
    changed = true;
    // Convert only finite in-range numbers; anything else is dropped so a
    // poisoned stray can never make the whole payload fail strict validation.
    if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
    const fraction = raw / 100;
    if (fraction < min || fraction > max) continue;
    if (assumptions[canonical] === undefined) assumptions[canonical] = fraction;
  }
  if (!changed) return value;
  return { ...value, profile: { ...profile, assumptions } };
}

/** Fill omitted top-level persisted sections with current application defaults. */
export function normalizePersistedState(value: unknown): FireOSState | null {
  const payload = convertLegacyAssumptionFields(dropMalformedMarketHistory(migratePersistedData(value)));
  if (!isPersistedPortfolioData(payload)) return null;

  const defaults = initializeState();
  const data = payload as Partial<FireOSState>;
  const normalized: FireOSState = {
    ...defaults,
    ...data,
    profile: { ...defaults.profile, ...data.profile },
    fundBuckets: mergeBucketsById(defaults.fundBuckets, data.fundBuckets),
    watchdogRules: data.watchdogRules ?? defaults.watchdogRules,
    swpSchedule: { ...defaults.swpSchedule, ...data.swpSchedule },
    taxCalendar: { ...defaults.taxCalendar, ...data.taxCalendar },
    insurance: {
      ...defaults.insurance,
      ...data.insurance,
      termLife: { ...defaults.insurance.termLife, ...data.insurance?.termLife },
      health: { ...defaults.insurance.health, ...data.insurance?.health },
      vehicle: { ...defaults.insurance.vehicle, ...data.insurance?.vehicle },
      policies: data.insurance?.policies ?? defaults.insurance.policies,
    },
    esopDetails: {
      ...defaults.esopDetails,
      ...data.esopDetails,
    },
    assistant: { ...defaults.assistant, ...data.assistant },
  };
  return defineMarketHistory(normalized, data.marketHistory ?? {});
}

/** Type guard for a complete in-memory state, including runtime-only fields. */
export function isFireOSState(value: unknown): value is FireOSState {
  if (!isRecord(value)) return false;
  if (!hasOnlyKeys(value, [...PERSISTED_STATE_KEYS, 'currentUser', '_lastSavedAt', '_syncMetadata'])) return false;
  const persistedData = Object.fromEntries(
    PERSISTED_STATE_KEYS.filter((key) => key in value).map((key) => [key, value[key]]),
  );
  const requiredPersistedKeys = PERSISTED_STATE_KEYS.filter((key) => !['niftyData', 'eurInr', 'eurInrData', 'marketHistory'].includes(key));
  if (!requiredPersistedKeys.every((key) => key in value) || !isPersistedPortfolioData(persistedData)) return false;
  if (value.currentUser !== null && !isRecord(value.currentUser)) return false;
  if (!isTimestamp(value._lastSavedAt)) return false;
  if (value._syncMetadata !== undefined) {
    if (!isRecord(value._syncMetadata)
      || !hasOnlyKeys(value._syncMetadata, ['lastSavedAt', 'lastSyncedAt', 'isDirty'])
      || !isTimestamp(value._syncMetadata.lastSavedAt)
      || (value._syncMetadata.lastSyncedAt !== undefined && !isTimestamp(value._syncMetadata.lastSyncedAt))
      || typeof value._syncMetadata.isDirty !== 'boolean') return false;
  }
  return true;
}

/**
 * Merge incoming state with existing state (for Firebase sync)
 * @param existing Current state
 * @param incoming New state from server
 * @returns Merged state
 */
export function mergeState(existing: FireOSState, incoming: Partial<FireOSState>): FireOSState {
  return {
    ...existing,
    // Only merge profile if provided
    ...(incoming.profile && { profile: { ...existing.profile, ...incoming.profile } }),
    // Only merge holdings if provided
    ...(incoming.mf && { mf: { ...existing.mf, ...incoming.mf } }),
    ...(incoming.fd && { fd: { ...existing.fd, ...incoming.fd } }),
    ...(incoming.epf && { epf: { ...existing.epf, ...incoming.epf } }),
    ...(incoming.sip && { sip: { ...existing.sip, ...incoming.sip } }),
    ...(incoming.esop && { esop: { ...existing.esop, ...incoming.esop } }),
    ...(incoming.bonds && { bonds: { ...existing.bonds, ...incoming.bonds } }),
    ...(incoming.demat && { demat: { ...existing.demat, ...incoming.demat } }),
    ...(incoming.liabilities && { liabilities: { ...existing.liabilities, ...incoming.liabilities } }),
    ...(incoming.rd && { rd: { ...existing.rd, ...incoming.rd } }),
    ...(incoming.gold && { gold: incoming.gold }),
    ...(incoming.govSchemes && { govSchemes: incoming.govSchemes }),
    ...(incoming.retirementAccounts && { retirementAccounts: incoming.retirementAccounts }),
    ...(incoming.realty && { realty: incoming.realty }),
    ...(incoming.budgets && { budgets: { ...existing.budgets, ...incoming.budgets } }),
    ...(incoming.expenseCategories && { expenseCategories: incoming.expenseCategories }),
    ...(incoming.nav && { nav: { ...existing.nav, ...incoming.nav } }),
    ...(incoming.niftyHigh && { niftyHigh: incoming.niftyHigh }),
    ...(incoming.niftyData !== undefined && { niftyData: incoming.niftyData }),
    ...(incoming.currencyRates && { currencyRates: { ...existing.currencyRates, ...incoming.currencyRates } }),
    ...(incoming.eurInr !== undefined && { eurInr: incoming.eurInr }),
    ...(incoming.eurInrData !== undefined && { eurInrData: incoming.eurInrData }),
    ...(incoming.alphaTrackerData && { alphaTrackerData: { ...existing.alphaTrackerData, ...incoming.alphaTrackerData } }),
    // Planning goals: union by id, incoming entries win
    ...(incoming.goals && {
      goals: Array.from(
        new Map([...existing.goals, ...incoming.goals].map((goal) => [goal.id, goal])).values(),
      ),
    }),
    // Fund buckets: union by id, incoming entries win
    ...(incoming.fundBuckets && { fundBuckets: mergeBucketsById(existing.fundBuckets, incoming.fundBuckets) }),
    // Watchdog rules: union by id, incoming entries win
    ...(incoming.watchdogRules && {
      watchdogRules: Array.from(
        new Map([...existing.watchdogRules, ...incoming.watchdogRules].map((rule) => [rule.id, rule])).values(),
      ),
    }),
    // SWP & Tax Engine fields
    ...(incoming.swpSchedule && { swpSchedule: { ...existing.swpSchedule, ...incoming.swpSchedule } }),
    ...(incoming.taxCalendar && { taxCalendar: { ...existing.taxCalendar, ...incoming.taxCalendar } }),
    ...(incoming.expenses && { expenses: incoming.expenses }),
    ...(incoming.transactionLedger && { transactionLedger: incoming.transactionLedger }),
    // Plan Tab fields
    ...(incoming.netWorthHistory && { 
      netWorthHistory: [
        ...existing.netWorthHistory, 
        ...incoming.netWorthHistory.filter(newSnap => !existing.netWorthHistory.some(oldSnap => oldSnap.date === newSnap.date))
      ].sort((a, b) => a.date.localeCompare(b.date))
    }),
    ...(incoming.completedActions && { completedActions: { ...existing.completedActions, ...incoming.completedActions } }),
    ...(incoming.achievedMilestones && { achievedMilestones: Array.from(new Set([...existing.achievedMilestones, ...incoming.achievedMilestones])) }),
    // Insurance Coverage
    insurance: {
      ...initializeState().insurance,
      ...existing.insurance,
      ...incoming.insurance,
      termLife: {
        ...initializeState().insurance.termLife,
        ...existing.insurance?.termLife,
        ...incoming.insurance?.termLife,
      },
      health: {
        ...initializeState().insurance.health,
        ...existing.insurance?.health,
        ...incoming.insurance?.health,
      },
      vehicle: {
        ...initializeState().insurance.vehicle,
        ...existing.insurance?.vehicle,
        ...incoming.insurance?.vehicle,
      },
      policies: incoming.insurance?.policies ?? existing.insurance?.policies ?? initializeState().insurance.policies,
    },
    // ESOP Details
    esopDetails: {
      ...initializeState().esopDetails,
      ...existing.esopDetails,
      ...incoming.esopDetails,
    },
    // Liquidation rules: union by id, incoming entries win
    ...(incoming.liquidationRules && {
      liquidationRules: Array.from(
        new Map(
          [...existing.liquidationRules, ...incoming.liquidationRules].map((rule) => [rule.id, rule]),
        ).values(),
      ),
    }),
    ...(incoming.assistant && { assistant: { ...existing.assistant, ...incoming.assistant } }),
    // Tasks: incoming list replaces wholesale so deletions are not resurrected by a union merge.
    ...(incoming.todos && { todos: incoming.todos }),
    // CAS import history: union by id (incoming wins), newest first, bounded.
    ...(incoming.casImports && {
      casImports: Array.from(new Map([...existing.casImports, ...incoming.casImports].map((r) => [r.id, r])).values())
        .sort((a, b) => b.importedAt.localeCompare(a.importedAt)).slice(0, MAX_CAS_IMPORTS),
    }),
    // Metadata is only set explicitly, never from incoming
    _lastSavedAt: incoming._lastSavedAt ?? existing._lastSavedAt,
  };
}
