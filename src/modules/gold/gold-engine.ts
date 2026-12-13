/** Pure gold valuation: SGB tranches + physical gold at a live 24K INR/gram spot. */
import type { GoldHoldings, PhysicalGoldHolding, SgbHolding } from '../../types/portfolio';

export interface GoldValuation {
  sgbValue: number;
  physicalValue: number;
  totalValue: number;
  /** Grams of 24K-equivalent gold held (SGB grams + purity-adjusted physical). */
  pureGrams: number;
  /** SGB interest accrued at 2.5% p.a. on purchase value (display only, not in value). */
  sgbAccruedInterest: number;
  priced: boolean;
}

const finiteNonNegative = (v: number) => Number.isFinite(v) && v >= 0;

export function pureGramsOf(holding: PhysicalGoldHolding): number {
  if (!finiteNonNegative(holding.grams) || !finiteNonNegative(holding.purityKarat)) return 0;
  return holding.grams * (Math.min(holding.purityKarat, 24) / 24);
}

export function sgbValueAt(holding: SgbHolding, inrPerGram24k: number | null): number | null {
  if (!finiteNonNegative(holding.grams) || inrPerGram24k === null || !finiteNonNegative(inrPerGram24k)) return null;
  return holding.grams * inrPerGram24k;
}

export function physicalValueAt(holding: PhysicalGoldHolding, inrPerGram24k: number | null): number | null {
  if (inrPerGram24k === null || !finiteNonNegative(inrPerGram24k)) return null;
  return pureGramsOf(holding) * inrPerGram24k;
}

/** Purchase-cost fallback value when no live spot is available. */
export function goldCostValue(gold: GoldHoldings): number {
  const sgb = (gold.sgb ?? []).reduce((s, h) => s + (finiteNonNegative(h.grams) && finiteNonNegative(h.purchasePricePerGram) ? h.grams * h.purchasePricePerGram : 0), 0);
  const physical = (gold.physical ?? []).reduce((s, h) => s + (finiteNonNegative(h.purchasePrice ?? NaN) ? (h.purchasePrice as number) : 0), 0);
  return sgb + physical;
}

export function valueGold(gold: GoldHoldings, inrPerGram24k: number | null): GoldValuation {
  const sgbList = gold.sgb ?? [];
  const physicalList = gold.physical ?? [];
  const pureGrams = sgbList.reduce((s, h) => s + (finiteNonNegative(h.grams) ? h.grams : 0), 0)
    + physicalList.reduce((s, h) => s + pureGramsOf(h), 0);
  const sgbAccruedInterest = sgbList.reduce((s, h) => {
    if (!finiteNonNegative(h.grams) || !finiteNonNegative(h.purchasePricePerGram)) return s;
    const years = Math.max(0, (Date.now() - Date.parse(h.issueDate)) / (365.25 * 86_400_000));
    return Number.isFinite(years) ? s + h.grams * h.purchasePricePerGram * 0.025 * years : s;
  }, 0);
  if (inrPerGram24k === null || !finiteNonNegative(inrPerGram24k)) {
    const cost = goldCostValue(gold);
    return { sgbValue: 0, physicalValue: 0, totalValue: cost, pureGrams, sgbAccruedInterest, priced: false };
  }
  const sgbValue = sgbList.reduce((s, h) => s + (sgbValueAt(h, inrPerGram24k) ?? 0), 0);
  const physicalValue = physicalList.reduce((s, h) => s + (physicalValueAt(h, inrPerGram24k) ?? 0), 0);
  return { sgbValue, physicalValue, totalValue: sgbValue + physicalValue, pureGrams, sgbAccruedInterest, priced: true };
}

/** Realty CAGR percent from purchase price/date to current value; null when not computable. */
export function realtyCagr(purchasePrice: number, purchaseDate: string | undefined, currentValue: number, now = new Date()): number | null {
  if (!finiteNonNegative(purchasePrice) || purchasePrice <= 0 || !finiteNonNegative(currentValue) || !purchaseDate) return null;
  const start = Date.parse(purchaseDate);
  if (!Number.isFinite(start)) return null;
  const years = (now.getTime() - start) / (365.25 * 86_400_000);
  if (years <= 0) return null;
  const cagr = (Math.pow(currentValue / purchasePrice, 1 / years) - 1) * 100;
  return Number.isFinite(cagr) ? cagr : null;
}
