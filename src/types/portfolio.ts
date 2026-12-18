/**
 * Portfolio and holding type definitions
 * Covers mutual funds, fixed deposits, EPF, SIP, ESOP, and demat stocks
 */
import { differenceInCalendarDays, differenceInCalendarYears, isValid, parse } from 'date-fns';

/**
 * Generic asset-class bucket ids. These are a small, stable vocabulary; the
 * per-bucket labels and target percentages are user data (`FundBucket`), and a
 * holding's bucket is user data (`SIPFund.bucketId`), never inferred from a
 * specific fund's name.
 */
export const FUND_BUCKET_IDS = ['large-cap', 'mid-cap', 'small-cap', 'gold', 'other'] as const;

export type FundBucketId = (typeof FUND_BUCKET_IDS)[number];

/** A user-owned asset-class bucket: display label plus target allocation. */
export interface FundBucket {
  id: FundBucketId;
  label: string;
  /** Target share of the tracked fund portfolio, 0-100. 0 means "unset". */
  targetPercent: number;
}

/** Represents a single SIP (Systematic Investment Plan) fund */
export interface SIPFund {
  name: string;
  schemeCode?: string; // Optional: can be looked up via fundMatcher
  /** User-assigned asset-class bucket; falls back to a generic name heuristic. */
  bucketId?: FundBucketId;
  units: number;
  startDate: string; // YYYY-MM format
  monthlyAmount: number;
  costBasis?: number; // Optional override for actual invested amount
}

/** Generic holding with amount and currency */
export interface Holding {
  amount: number;
  currency: string;
  /** Optional early-redemption penalty for fixed deposits, expressed 0..1. */
  earlyRedemptionPenaltyRate?: number;
  /** Optional deposit detail (FD/RD-style). Absent on legacy bare amounts. */
  bank?: string;
  /** Annual interest rate in percent, e.g. 7.1 for 7.1% p.a. */
  ratePercent?: number;
  /** Maturity date `YYYY-MM-DD`. */
  maturityDate?: string;
  /** Start date `YYYY-MM-DD`. */
  startDate?: string;
  /** Compounding periods per year (1 annual, 4 quarterly, 12 monthly). */
  compoundingPerYear?: number;
}

/** A recurring deposit: fixed monthly contribution until maturity. */
export interface RecurringDeposit {
  bank: string;
  monthlyAmount: number;
  ratePercent: number;
  startDate: string;
  maturityDate: string;
  /** Months already paid; derived from dates when absent. */
  monthsPaid?: number;
}

export type RecurringDeposits = Record<string, RecurringDeposit>;

/** Sovereign Gold Bond tranche. Value = grams × live 24K INR/gram when priced. */
export interface SgbHolding {
  tranche: string;
  grams: number;
  purchasePricePerGram: number;
  issueDate: string;
  maturityDate: string;
}

/** Physical gold (coin/bar/jewellery). Pure grams = grams × karat/24. */
export interface PhysicalGoldHolding {
  kind: 'coin' | 'bar' | 'jewellery' | 'other';
  grams: number;
  purityKarat: number;
  purchasePrice?: number;
  storageLocation?: string;
  photoUrl?: string;
  label?: string;
}

export interface GoldHoldings {
  sgb: SgbHolding[];
  physical: PhysicalGoldHolding[];
}

/** Post-office / government small-savings scheme (PPF, SSY, NSC, MIS). */
export type GovSchemeKind = 'PPF' | 'SSY' | 'NSC' | 'MIS' | 'other';

export interface GovSchemeHolding {
  scheme: GovSchemeKind;
  balance: number;
  ratePercent?: number;
  startDate?: string;
  maturityDate?: string;
  annualDeposit?: number;
}

/** Retirement account with contribution + growth inputs (EPF/VPF/NPS). */
export type RetirementAccountKind = 'EPF' | 'VPF' | 'NPS' | 'other';

export interface RetirementAccount {
  kind: RetirementAccountKind;
  label: string;
  balance: number;
  monthlyContribution?: number;
  ratePercent?: number;
  startDate?: string;
}

/** Real-estate holding valued manually (no map/AI grading). */
export type RealtyKind = 'plot' | 'flat' | 'house' | 'commercial' | 'farmland' | 'other';

export interface RealtyHolding {
  name: string;
  kind: RealtyKind;
  purchasePrice: number;
  purchaseDate?: string;
  currentValue: number;
  city?: string;
}

/** Represents a user-defined portfolio holding with an expected annual return */
export interface OtherHolding {
  name: string;
  amount: number;
  annualReturn: number;
}

/** A bounded liability recorded in INR for net-worth calculations. */
export interface Liability {
  name: string;
  /** Outstanding balance in INR (what net worth subtracts). */
  amount: number;
  /** Optional loan detail for EMI/prepayment math. All absent on legacy rows. */
  principal?: number;
  annualRatePercent?: number;
  emiAmount?: number;
  tenureMonths?: number;
  startDate?: string;
  /** Day of month the EMI falls due (1–28). */
  dueDay?: number;
}

export type Liabilities = Record<string, Liability>;

/** Represents a demat stock holding (from Consolidated Account Statement) */
export interface DematHolding {
  isin: string;
  quantity: number;
  currentValue: number; // INR
  name: string;
}

/** Represents alpha/benchmark tracking data for a fund */
export interface AlphaTrackerData {
  fund: string; // Fund name (user-entered)
  benchmark: string; // Benchmark index name (e.g., "Nifty 500 TRI")
  year: number; // Year of tracking (e.g., 2024, 2025, 2026)
  return: number; // Fund return percentage
  benchmarkReturn: number; // Benchmark return percentage
}

/** Fallback FI corpus target (₹5.5Cr) used when `Profile.fiTarget` is unset. */
export const DEFAULT_FI_TARGET = 55_000_000;

/** Portfolio profile information */
export interface PortfolioProfile {
  name: string;
  dateOfBirth: string;
  age: number;
  taxSlabRate: number;
  monthlyExpenses: number; // monthly ₹ — legacy key name was monthlyExpenses; consumers multiply by 12
  fiTarget: number | null; // FI corpus target; null means never entered, 0 means explicitly set to ₹0
  monthlyIncome: number;
  /** Opt-in browser notifications for reminders/stale data (app-open only). */
  notificationsEnabled?: boolean;
  /** Single projection assumptions source (fractions, not percents). */
  assumptions?: {
    expectedReturn?: number;
    inflation?: number;
    withdrawalRate?: number;
    sipStepUp?: number;
  };
  /** Planned retirement age (defaults to age + 25 if not set). */
  retirementAge?: number | null;
  /** Expected life expectancy (defaults to 85 if not set). */
  lifeExpectancy?: number | null;
}

export const DEFAULT_ASSUMPTIONS = {
  expectedReturn: 0.1,
  inflation: 0.06,
  withdrawalRate: 0.04,
  sipStepUp: 0.1,
} as const;

const ASSUMPTION_BOUNDS: Record<keyof typeof DEFAULT_ASSUMPTIONS, { min: number; max: number }> = {
  expectedReturn: { min: -0.5, max: 1 },
  inflation: { min: -0.5, max: 1 },
  withdrawalRate: { min: 0.001, max: 1 },
  sipStepUp: { min: -0.5, max: 1 },
};

/** Resolve user assumptions with defaults; invalid values fall back per-field. */
export function resolveAssumptions(profile: PortfolioProfile) {
  const pick = (value: number | undefined, fallback: number, min: number, max: number) =>
    typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : fallback;
  return {
    expectedReturn: pick(profile.assumptions?.expectedReturn, DEFAULT_ASSUMPTIONS.expectedReturn, -0.5, 1),
    inflation: pick(profile.assumptions?.inflation, DEFAULT_ASSUMPTIONS.inflation, -0.5, 1),
    withdrawalRate: pick(profile.assumptions?.withdrawalRate, DEFAULT_ASSUMPTIONS.withdrawalRate, 0.001, 1),
    sipStepUp: pick(profile.assumptions?.sipStepUp, DEFAULT_ASSUMPTIONS.sipStepUp, -0.5, 1),
  };
}

/**
 * Per-field provenance: a field is 'user' when a stored value passes the same
 * validity test as `resolveAssumptions` AND differs from the default; a value
 * stored exactly equal to the default is indistinguishable and reported 'default'.
 * Mirrors the `resolveAssumptions` fallback bounds so provenance can never
 * disagree with the resolved value.
 */
export function assumptionProvenance(profile: PortfolioProfile): {
  byField: Record<keyof typeof DEFAULT_ASSUMPTIONS, 'user' | 'default'>;
  /** Field names currently falling back to defaults, in canonical order. */
  defaultsInUse: (keyof typeof DEFAULT_ASSUMPTIONS)[];
  /** True when the FI goal shown is the built-in default (fiTarget never entered). */
  goalIsDefault: boolean;
} {
  const byField = {} as Record<keyof typeof DEFAULT_ASSUMPTIONS, 'user' | 'default'>;
  const defaultsInUse: (keyof typeof DEFAULT_ASSUMPTIONS)[] = [];
  for (const field of Object.keys(DEFAULT_ASSUMPTIONS) as (keyof typeof DEFAULT_ASSUMPTIONS)[]) {
    const value = profile.assumptions?.[field];
    const { min, max } = ASSUMPTION_BOUNDS[field];
    const isUser =
      typeof value === 'number' &&
      Number.isFinite(value) &&
      value >= min &&
      value <= max &&
      value !== DEFAULT_ASSUMPTIONS[field];
    byField[field] = isUser ? 'user' : 'default';
    if (!isUser) defaultsInUse.push(field);
  }
  return { byField, defaultsInUse, goalIsDefault: profile.fiTarget === null };
}

export function calculateAgeFromDateOfBirth(dateOfBirth: string, today = new Date()): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) return null;
  // Legacy Date.UTC windowing mapped years 0000-0099 to 1900-1999 and failed the
  // round-trip check, so those inputs never produced an age. Keep that boundary.
  if (Number(dateOfBirth.slice(0, 4)) < 100) return null;

  const birthDate = parse(dateOfBirth, 'yyyy-MM-dd', today);
  if (!isValid(birthDate)) return null;

  // Project today's UTC calendar fields onto local time so date-fns calendar
  // math reproduces the original UTC arithmetic.
  const todayDate = new Date(0);
  todayDate.setFullYear(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  todayDate.setHours(0, 0, 0, 0);

  let age = differenceInCalendarYears(todayDate, birthDate);
  // Compare the anniversary inside today's year so the year gap cannot mask an
  // upcoming birthday (Feb 29 rolls to Mar 1 in non-leap years, as before).
  const anniversary = new Date(todayDate.getFullYear(), birthDate.getMonth(), birthDate.getDate());
  if (differenceInCalendarDays(anniversary, todayDate) > 0) age -= 1;
  return age >= 0 ? age : null;
}

/** Collection of SIP funds indexed by key (e.g., "sip1", "sip2") */
export type SIPFunds = Record<string, SIPFund>;

/** Collection of holdings indexed by key */
export type Holdings = Record<string, Holding>;

/** Collection of user-defined holdings indexed by stable form key */
export type OtherHoldings = Record<string, OtherHolding>;

/** Collection of demat holdings indexed by ISIN */
export type DematHoldings = Record<string, DematHolding>;

/** Collection of alpha tracker data entries */
export type AlphaTrackerDataCollection = Record<string, AlphaTrackerData>;
