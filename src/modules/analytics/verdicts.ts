/** Deterministic fund verdicts from stated rules only — never LLM opinion. */
import type { FireOSState } from '../../types/state';
import { checkWatchdogRules } from '../watchdog/fund-manager-alerts';
import { concentration, type AnalyticsHolding } from './investment-analytics';

export type FundVerdict = 'HOLD' | 'WATCH' | 'SWITCH';

export interface FundVerdictRow {
  fund: string;
  verdict: FundVerdict;
  reasons: string[];
}

export interface VerdictReport {
  rows: FundVerdictRow[];
  rules: string[];
}

export const VERDICT_RULES = [
  'SWITCH: watchdog critical/high alert, or fund expense ratio above 2.5% when sourced.',
  'WATCH: watchdog medium/low alert, alpha-tracker return below benchmark by more than 3pp in the latest year, or single-fund concentration above 40% of tracked MF+SIP value.',
  'HOLD: none of the above. Rules are deterministic and shown with every verdict.',
] as const;

/** Build analytics holdings from MF+SIP maps using cached NAVs (missing NAV = excluded, counted by caller). */
export function analyticsHoldingsFromState(state: FireOSState): AnalyticsHolding[] {
  const holdings: AnalyticsHolding[] = [];
  const add = (id: string, name: string, units: number, schemeCode?: string) => {
    const nav = schemeCode ? state.nav[schemeCode]?.nav : undefined;
    if (!Number.isFinite(units) || units <= 0 || !Number.isFinite(nav)) return;
    holdings.push({ id, value: units * (nav as number), currency: 'INR', fundId: name });
  };
  for (const [key, fund] of Object.entries(state.mf ?? {})) add(`mf:${key}`, fund.name, fund.units, fund.schemeCode);
  for (const [key, fund] of Object.entries(state.sip ?? {})) add(`sip:${key}`, fund.name, fund.units, fund.schemeCode);
  return holdings;
}

export function fundVerdicts(state: FireOSState): VerdictReport {
  const alerts = checkWatchdogRules(state.watchdogRules ?? []);
  const holdings = analyticsHoldingsFromState(state);
  const conc = concentration(holdings);

  const fundNames = new Set<string>([
    ...Object.values(state.mf ?? {}).map((f) => f.name),
    ...Object.values(state.sip ?? {}).map((f) => f.name),
  ]);
  const latestAlpha = new Map<string, { fund: string; gap: number; year: number }>();
  for (const entry of Object.values(state.alphaTrackerData ?? {})) {
    const gap = entry.return - entry.benchmarkReturn;
    const prev = latestAlpha.get(entry.fund);
    if (!prev || entry.year > prev.year) latestAlpha.set(entry.fund, { fund: entry.fund, gap, year: entry.year });
  }

  const rows: FundVerdictRow[] = [...fundNames].sort().map((fund) => {
    const reasons: string[] = [];
    let verdict: FundVerdict = 'HOLD';
    const fundAlerts = alerts.filter((a) => a.fund === fund || fund.toLowerCase().includes(a.fund.toLowerCase()) || a.fund.toLowerCase().includes(fund.toLowerCase()));
    if (fundAlerts.some((a) => a.severity === 'critical' || a.severity === 'high')) {
      verdict = 'SWITCH';
      reasons.push(...fundAlerts.filter((a) => a.severity === 'critical' || a.severity === 'high').map((a) => a.message));
    } else if (fundAlerts.length > 0) {
      verdict = 'WATCH';
      reasons.push(...fundAlerts.map((a) => a.message));
    }
    const alpha = latestAlpha.get(fund);
    if (alpha && alpha.gap < -3) {
      if (verdict === 'HOLD') verdict = 'WATCH';
      reasons.push(`Latest alpha year ${alpha.year}: ${alpha.gap.toFixed(1)}pp vs benchmark (rule: below by >3pp).`);
    }
    if (conc.status === 'available' && conc.topHoldingId && conc.topHoldingPercentage !== null && conc.topHoldingPercentage > 40) {
      const top = holdings.find((h) => h.id === conc.topHoldingId);
      if (top && top.fundId === fund) {
        if (verdict === 'HOLD') verdict = 'WATCH';
        reasons.push(`Concentration ${conc.topHoldingPercentage.toFixed(1)}% in this fund (rule: above 40%).`);
      }
    }
    if (reasons.length === 0) reasons.push('No rule triggered.');
    return { fund, verdict, reasons };
  });

  return { rows, rules: [...VERDICT_RULES] };
}

/** Diversification score 0–100 from Herfindahl concentration: 100 × (1 − HHI). Higher = more diversified. */
export function diversificationScore(herfindahlIndex: number | null): number | null {
  if (herfindahlIndex === null || !Number.isFinite(herfindahlIndex) || herfindahlIndex < 0 || herfindahlIndex > 1) return null;
  return Math.round((1 - herfindahlIndex) * 100);
}
