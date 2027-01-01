import { Card } from '../../ui';
import { fiProgress, totalNetWorth, type TotalNetWorthKPI } from '../../../modules/dashboard/kpis';
import { projectDefaultRetirement, type RetirementProjection } from '../../../modules/retirement/retirement-engine';
import { calculateCoastFire } from '../../../modules/calculators/scenario-modeler';
import { resolveAssumptions } from '../../../types/portfolio';
import type { FireOSState } from '../../../types/state';

interface FireNarrativeProps {
  state: FireOSState;
  netWorth?: TotalNetWorthKPI;
  fi?: ReturnType<typeof fiProgress>;
  projection?: RetirementProjection;
}

export function FireNarrativeWidget({
  state,
  netWorth: providedNetWorth,
  fi: providedFi,
  projection: providedProjection,
}: FireNarrativeProps) {
  const netWorth = providedNetWorth ?? totalNetWorth(state);
  const age = Number.isFinite(state.profile.age) && state.profile.age > 0 ? state.profile.age : 30;
  const monthlyContribution = Object.values(state.sip).reduce(
    (sum, fund) => sum + (Number.isFinite(fund.monthlyAmount) ? Math.max(0, fund.monthlyAmount) : 0),
    0,
  );
  const assumptions = resolveAssumptions(state.profile);
  const projection =
    providedProjection ??
    projectDefaultRetirement({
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
  const fi = providedFi ?? fiProgress(state);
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
      ? calculateCoastFire(netWorth.netWorth, fiTarget, assumptions.expectedReturn, age, retirementAge)
      : null;

  const statusHeadline =
    projection.status === 'projected'
      ? 'On track under assumptions'
      : projection.status === 'already-retired'
        ? 'Already retired'
        : projection.status === 'unreachable'
          ? 'Shortfall under assumptions'
          : 'Not yet projected';

  const detailPieces: string[] = [];
  detailPieces.push(`${fi.progressPercent.toFixed(0)}% progress`);

  if (fi.yearsRemaining !== null) {
    detailPieces.push(
      fi.yearsRemaining === 0
        ? 'Financial independence achieved'
        : `${fi.yearsRemaining} yrs remaining`,
    );
  }

  if (coast !== null && coast.coastAge !== null) {
    detailPieces.push(
      `Coast FIRE at age ${coast.coastAge.toFixed(1)} (${(coast.yearsToCoast ?? 0).toFixed(0)} yrs away)`,
    );
  }

  if (state.profile.retirementAge && state.profile.retirementAge > 0) {
    const yearsToTarget = Math.max(0, state.profile.retirementAge - age);
    const targetYear = new Date().getFullYear() + Math.round(yearsToTarget);
    detailPieces.push(`Target year: ${targetYear} (age ${state.profile.retirementAge})`);
  }

  return (
    <Card className="flex h-full flex-col gap-1.5">
      <p className="text-xs font-medium text-(--color-muted-foreground)">Financial independence narrative</p>
      <p className="font-(--font-display) text-lg font-bold tracking-tight text-(--color-foreground)">
        {statusHeadline}
      </p>
      <p className="text-sm text-(--color-muted-foreground) tabular-nums">
        {detailPieces.join(' · ')}
      </p>
      <p className="mt-auto text-xs text-(--color-muted-foreground) tabular-nums">
        {Math.round(assumptions.expectedReturn * 100)}% return · {Math.round(assumptions.inflation * 100)}% inflation ·{' '}
        {Math.round(assumptions.withdrawalRate * 100)}% withdrawal
        {projection.uncertainty === 'insufficient-data' ? ' · partial data' : ''}
      </p>
    </Card>
  );
}