/** Monthly-baseline dip alert: current Nifty vs first fetched level this month. Pure + storage-free. */
export interface DipAlert {
  baseline: number;
  current: number;
  dipPercent: number;
  monthKey: string;
}

export function monthKeyFor(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

export function dipFromBaseline(baseline: number, current: number): number | null {
  if (!Number.isFinite(baseline) || baseline <= 0 || !Number.isFinite(current) || current <= 0) return null;
  return ((baseline - current) / baseline) * 100;
}

export function evaluateDip(
  stored: { price: number; month: string } | null,
  current: number,
  now = new Date(),
): { alert: DipAlert | null; nextStored: { price: number; month: string } } {
  const monthKey = monthKeyFor(now);
  if (!stored || stored.month !== monthKey || !Number.isFinite(stored.price) || stored.price <= 0) {
    return { alert: null, nextStored: { price: current, month: monthKey } };
  }
  const dipPercent = dipFromBaseline(stored.price, current);
  if (dipPercent === null) return { alert: null, nextStored: stored };
  return { alert: { baseline: stored.price, current, dipPercent, monthKey }, nextStored: stored };
}
