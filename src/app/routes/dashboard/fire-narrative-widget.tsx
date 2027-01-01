import { Card, MetricRow } from '../../ui';
import { formatCurrency, formatPercentage, localISODate } from '../../../lib/formatters';
import { fiProgress, floatIndicator, totalNetWorth } from '../../../modules/dashboard/kpis';
import { projectDefaultRetirement } from '../../../modules/retirement/retirement-engine';
import { calculateCoastFire } from '../../../modules/calculators/scenario-modeler';
import { resolveAssumptions } from '../../../types/portfolio';
import type { FireOSState } from '../../../types/state';

const TONE_CLASS = {
  positive: 'text-(--color-accent)',
  negative: 'text-(--color-destructive)',
  neutral: 'text-(--color-foreground)',
} as const;

function toneFor(value: number | null): keyof typeof TONE_CLASS {
  if (value === null) return 'neutral';
  return value >= 0 ? 'positive' : 'negative';
}

export function FireNarrativeWidget({ state }: { state: FireOSState }) {
  const netWorth = totalNetWorth(state);
  const age = Number.isFinite(state.profile.age) && state.profile.age > 0 ? state.profile.age : 30;
  const monthlyContribution = Object.values(state.sip).reduce(
    (sum, fund) => sum + (Number.isFinite(fund.monthlyAmount) ? Math.max(0, fund.monthlyAmount) : 0),
    0,
  );
  const assumptions = resolveAssumptions(state.profile);
  const projection = projectDefaultRetirement({
    ...netWorth.breakdown,
    liabilities: netWorth.liabilities,
    currentAge: age,
    monthlyExpenses: Math.max(0, state.profile.monthlyExpenses || 0) * 12,
    monthlyContribution,
    taxRate: Math.min(0.99, Math.max(0, (state.profile.taxSlabRate || 0) / 100)),
    dataComplete: !netWorth.valuation.hasUnknownValues,
    assumptions,
    retirementAge: state.profile.retirementAge ?? undefined,
    lifeExpectancy: state.profile.lifeExpectancy ?? undefined,
  });
  const fi = fiProgress(state);
  const fiTarget = fi.fiTarget;
  const retirementAge = state.profile.retirementAge ?? 60;
  const coast =
    fiTarget !== null &&
    Number.isFinite(fiTarget) &&
    fiTarget > 0 &&
    Number.isFinite(netWorth.netWorth) &&
    netWorth.netWorth >= 0 &&
    Number.isFinite(assumptions.expectedReturn) &&
    assumptions.expectedReturn > -1 &&
    Number.isFinite(retirementAge) &&
    retirementAge >= age
      ? calculateCoastFire(
          netWorth.netWorth,
          fiTarget,
          assumptions.expectedReturn,
          age,
          retirementAge,
        )
      : null;

  const label = projection.status === 'projected'
    ? 'On track under assumptions'
    : projection.status === 'already-retired'
      ? 'Already retired'
      : projection.status === 'unreachable'
        ? 'Shortfall under assumptions'
        : 'Not yet projected';

  const detailPieces: string[] = [];

  // FI progress
  detailPieces.push(`${fi.progressPercent.toFixed(0)}% progress`);

  // Years remaining (from fiProgress)
  if (fi.yearsRemaining !== null) {
    detailPieces.push(
      fi.yearsRemaining === 0
        ? 'Financial independence achieved'
        : `Years remaining: ${fi.yearsRemaining}`,
    );
  }

  // Coast age
  if (coast !== null && coast.coastAge !== null) {
    detailPieces.push(
      `Coast FIRE at ${coast.coastAge.toFixed(1)} years • ${(coast.yearsToCoast ?? 0).toFixed(0)} years to coast`,
    );
  }

  // Projected retirement date
  if (state.profile.retirementAge) {
    const projectedRetirementDate = new Date();
    projectedRetirementDate.setFullYear(state.profile.retirementAge);
    detailPieces.push(
      `Projected retirement: ${localISODate(projectedRetirementDate)}`,
    );
  }

  // Status
  const statusText = label.split(' ')[0];

  return (
    <Card className="flex h-full flex-col gap-1.5">
      <p className="text-[11px] font-semibold tracking-widest text-(--color-muted-foreground) uppercase">Financial independence narrative</p>
      <p className="text-lg font-bold tracking-tight text-(--color-foreground)">{statusText}</p>
      <p className="text-sm text-(--color-muted-foreground)">{detailPieces.join(' • ')}</p>
      <p className="mt-auto text-xs text-(--color-muted-foreground)">{Math.round(assumptions.expectedReturn * 100)}% expected return • {Math.round(assumptions.inflation * 100)}% inflation • {Math.round(assumptions.withdrawalRate * 100)}% withdrawal{projection.uncertainty === 'insufficient-data' ? ' • partial data' : ''}</p>
    </Card>
  );
}