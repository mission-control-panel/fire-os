/** Pure loan EMI + prepayment math. Outstanding balance stays the net-worth input. */
import type { Liability } from '../../types/portfolio';

const finitePositive = (v: number) => Number.isFinite(v) && v > 0;

export function emiFor(principal: number, annualRatePercent: number, tenureMonths: number): number | null {
  if (!finitePositive(principal) || !finitePositive(tenureMonths) || !Number.isFinite(annualRatePercent) || annualRatePercent < 0) return null;
  const r = annualRatePercent / 1200;
  if (r === 0) return principal / tenureMonths;
  const factor = Math.pow(1 + r, tenureMonths);
  const emi = (principal * r * factor) / (factor - 1);
  return Number.isFinite(emi) ? emi : null;
}

export interface PrepayResult {
  monthsWithoutPrepay: number | null;
  monthsWithPrepay: number | null;
  interestWithoutPrepay: number | null;
  interestWithPrepay: number | null;
  interestSaved: number | null;
  monthsSaved: number | null;
}

function amortize(balance: number, annualRatePercent: number, monthlyPayment: number): { months: number; interest: number } | null {
  if (!finitePositive(balance) || !finitePositive(monthlyPayment) || !Number.isFinite(annualRatePercent) || annualRatePercent < 0) return null;
  const r = annualRatePercent / 1200;
  if (monthlyPayment <= balance * r) return null;
  let bal = balance;
  let interest = 0;
  let months = 0;
  while (bal > 0.005 && months < 1200) {
    const monthInterest = bal * r;
    interest += monthInterest;
    bal = bal + monthInterest - monthlyPayment;
    months += 1;
    if (bal < 0) bal = 0;
  }
  return months < 1200 ? { months, interest } : null;
}

/** Compare payoff with/without a one-time prepayment against the outstanding balance. */
export function prepayImpact(liability: Liability, prepayAmount: number): PrepayResult {
  const empty: PrepayResult = { monthsWithoutPrepay: null, monthsWithPrepay: null, interestWithoutPrepay: null, interestWithPrepay: null, interestSaved: null, monthsSaved: null };
  const balance = liability.amount;
  const rate = liability.annualRatePercent ?? 0;
  const emi = liability.emiAmount ?? (liability.principal && liability.tenureMonths ? emiFor(liability.principal, rate, liability.tenureMonths) : null);
  if (!finitePositive(balance) || emi === null || !finitePositive(emi) || !Number.isFinite(prepayAmount) || prepayAmount < 0) return empty;
  const base = amortize(balance, rate, emi);
  if (!base) return empty;
  const reduced = Math.max(0, balance - prepayAmount);
  if (reduced === 0) {
    return { monthsWithoutPrepay: base.months, monthsWithPrepay: 0, interestWithoutPrepay: base.interest, interestWithPrepay: 0, interestSaved: base.interest, monthsSaved: base.months };
  }
  const withPrepay = amortize(reduced, rate, emi);
  if (!withPrepay) return { ...empty, monthsWithoutPrepay: base.months, interestWithoutPrepay: base.interest };
  return {
    monthsWithoutPrepay: base.months,
    monthsWithPrepay: withPrepay.months,
    interestWithoutPrepay: base.interest,
    interestWithPrepay: withPrepay.interest,
    interestSaved: base.interest - withPrepay.interest,
    monthsSaved: base.months - withPrepay.months,
  };
}

/** Next EMI due date (YYYY-MM-DD) on/after today for a dueDay 1–28; null without dueDay. */
export function nextEmiDate(liability: Liability, now = new Date()): string | null {
  const day = liability.dueDay;
  if (!day || !Number.isInteger(day) || day < 1 || day > 28) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const thisMonth = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(day)}`;
  if (thisMonth >= today) return thisMonth;
  const next = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  return `${next.getFullYear()}-${pad(next.getMonth() + 1)}-${pad(day)}`;
}
