/** Pure FD/RD maturity math. FD value compounds the recorded amount; RD accumulates monthly deposits. */
import type { Holding, RecurringDeposit } from '../../types/portfolio';

const finiteNonNegative = (v: number) => Number.isFinite(v) && v >= 0;

export function monthsBetween(startDate: string, endDate: string): number {
  const a = Date.parse(startDate);
  const b = Date.parse(endDate);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return 0;
  const da = new Date(a);
  const db = new Date(b);
  let months = (db.getFullYear() - da.getFullYear()) * 12 + (db.getMonth() - da.getMonth());
  if (db.getDate() < da.getDate()) months -= 1;
  return Math.max(0, months);
}

/** Projected FD maturity value; null without rate/dates. Recorded amount is principal. */
export function fdMaturityValue(holding: Holding): number | null {
  if (!finiteNonNegative(holding.amount) || !finiteNonNegative(holding.ratePercent ?? NaN)) return null;
  if (!holding.startDate || !holding.maturityDate) return null;
  const start = new Date(`${holding.startDate}T00:00:00Z`);
  const end = new Date(`${holding.maturityDate}T00:00:00Z`);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) return null;
  // Calendar-year fraction (anniversaries + day remainder) so 1yr = exactly 1.
  let years = end.getUTCFullYear() - start.getUTCFullYear();
  const anniversary = new Date(Date.UTC(end.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()));
  if (end.getTime() < anniversary.getTime()) years -= 1;
  const lastAnniversary = new Date(Date.UTC(start.getUTCFullYear() + years, start.getUTCMonth(), start.getUTCDate()));
  const nextAnniversary = new Date(Date.UTC(start.getUTCFullYear() + years + 1, start.getUTCMonth(), start.getUTCDate()));
  const span = nextAnniversary.getTime() - lastAnniversary.getTime();
  const fraction = span > 0 ? (end.getTime() - lastAnniversary.getTime()) / span : 0;
  years = Math.max(0, years + fraction);
  if (!Number.isFinite(years)) return null;
  const n = finiteNonNegative(holding.compoundingPerYear ?? 4) && (holding.compoundingPerYear ?? 4) > 0 ? (holding.compoundingPerYear as number) : 4;
  const value = holding.amount * Math.pow(1 + (holding.ratePercent as number) / 100 / n, n * years);
  return Number.isFinite(value) ? value : null;
}

const localDate = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function rdMonthsPaid(rd: RecurringDeposit, now = new Date()): number {
  if (finiteNonNegative(rd.monthsPaid ?? NaN)) return Math.floor(rd.monthsPaid as number);
  // Inclusive: a deposit starting Jan 1 has 1 payment by Jan 1, 6 by Jul 1.
  return monthsBetween(rd.startDate, localDate(now));
}

/** RD maturity value: monthly deposits compounded at the deposit rate (quarterly compounding). */
export function rdMaturityValue(rd: RecurringDeposit): number | null {
  if (!finiteNonNegative(rd.monthlyAmount) || !finiteNonNegative(rd.ratePercent)) return null;
  const totalMonths = monthsBetween(rd.startDate, rd.maturityDate);
  if (totalMonths <= 0) return rd.monthlyAmount * 0;
  const quarterlyRate = rd.ratePercent / 100 / 4;
  let value = 0;
  for (let m = 0; m < totalMonths; m++) {
    const monthsLeft = totalMonths - m;
    const quarters = monthsLeft / 3;
    value += rd.monthlyAmount * Math.pow(1 + quarterlyRate, quarters);
  }
  return Number.isFinite(value) ? value : null;
}

export function rdInvested(rd: RecurringDeposit, now = new Date()): number {
  return rd.monthlyAmount * rdMonthsPaid(rd, now);
}

export function rdCurrentValue(rd: RecurringDeposit, now = new Date()): number {
  const paid = rdMonthsPaid(rd, now);
  if (paid <= 0 || !finiteNonNegative(rd.ratePercent)) return rd.monthlyAmount * paid;
  const quarterlyRate = rd.ratePercent / 100 / 4;
  let value = 0;
  for (let m = 0; m < paid; m++) {
    value += rd.monthlyAmount * Math.pow(1 + quarterlyRate, (paid - m) / 3);
  }
  return Number.isFinite(value) ? value : rd.monthlyAmount * paid;
}
