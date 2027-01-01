import { Card, MetricRow } from '../../ui';
import { formatCurrency, formatPercentage, localISODate } from '../../../lib/formatters';
import { calculateGoalProgress } from '../../../modules/dashboard/goal-tracker';
import { fiProgress, floatIndicator, sipStatus, totalNetWorth, type TotalNetWorthKPI } from '../../../modules/dashboard/kpis';
import { projectDefaultRetirement, type RetirementProjection } from '../../../modules/retirement/retirement-engine';
import { portfolioSafetyReport, type PortfolioSafetyReport } from '../../../modules/financial-safety/safety-engine';
import type { FireOSState, Goal } from '../../../types/state';
import { resolveAssumptions } from '../../../types/portfolio';

const TONE_CLASS = {
  positive: 'text-(--color-status-positive)',
  negative: 'text-(--color-status-danger)',
  neutral: 'text-(--color-foreground)',
} as const;

function toneFor(value: number | null): keyof typeof TONE_CLASS {
  if (value === null) return 'neutral';
  return value >= 0 ? 'positive' : 'negative';
}

/** Dense single-line KPI band: one row per metric, tabular figures, hairline dividers. */
export function KpiRow({
  state,
  netWorth: providedNw,
  fi: providedFi,
}: {
  state: FireOSState;
  netWorth?: TotalNetWorthKPI;
  fi?: ReturnType<typeof fiProgress>;
}) {
  const nw = providedNw ?? totalNetWorth(state);
  const sip = sipStatus(state);
  const fi = providedFi ?? fiProgress(state);
  const nifty = floatIndicator(state);

  const rows = [
    {
      label: 'Total Net Worth',
      value: formatCurrency(nw.netWorth, 0),
      detail: nw.valuation.hasUnknownValues
        ? `${nw.valuation.coveragePercent!.toFixed(0)}% priced${nw.valuation.staleHoldings ? ` · ${nw.valuation.staleHoldings} stale` : ''} · ${nw.valuation.unpricedHoldings} unpriced`
        : `Assets ${formatCurrency(nw.assets, 0)} · Liabilities ${formatCurrency(nw.liabilities, 0)}`,
      tone: 'neutral' as const,
    },
    {
      label: 'SIP P&L',
      value: sip.totalPL === null ? 'Not yet priced' : formatCurrency(sip.totalPL, 0),
      detail: sip.valuation.hasUnknownValues
        ? `${sip.valuation.coveragePercent!.toFixed(0)}% priced${sip.valuation.staleHoldings ? ` · ${sip.valuation.staleHoldings} stale` : ''} · ${sip.valuation.unpricedHoldings} unpriced`
        : `Invested ${formatCurrency(sip.totalInvested, 0)} · Current ${formatCurrency(sip.totalCurrentValue, 0)}`,
      tone: toneFor(sip.totalPL),
    },
    {
      label: 'SIP XIRR',
      value: sip.totalXIRR === null ? 'Not yet priced' : formatPercentage(sip.totalXIRR, 1),
      detail:
        sip.totalXIRRProvenance === 'actual-ledger'
          ? 'Actual ledger flows'
          : sip.totalXIRRProvenance === 'estimated-sip'
            ? 'Estimated from SIP schedule'
            : 'Insufficient current, linked data',
      tone: toneFor(sip.totalXIRR),
    },
    {
      label: 'FI Progress',
      value: `${fi.progressPercent.toFixed(0)}%`,
      detail: fi.targetSet
        ? (fi.fiTarget ?? 0) > 0
          ? fi.yearsRemaining === null
            ? 'Not yet achieved'
            : 'Target achieved'
          : 'FI target set to ₹0'
        : 'No FI target set',
      tone: 'neutral' as const,
    },
    {
      label: 'Market Drawdown',
      value: nifty.drawdownPercent === null ? 'Not yet priced' : `${nifty.drawdownPercent.toFixed(0)}%`,
      detail: 'From 52-week high',
      tone: 'neutral' as const,
    },
  ];

  return (
    <Card className="p-0">
      <div className="grid divide-y divide-(--color-border) sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-5 lg:divide-x">
        {rows.map((row) => (
          <MetricRow
            key={row.label}
            label={row.label}
            value={<span className={TONE_CLASS[row.tone]}>{row.value}</span>}
            context={row.detail}
          />
        ))}
      </div>
    </Card>
  );
}

/** Read-only FIRE projection using the same pure engine shared with the assistant. */
export function RetirementReadinessCard({
  state,
  netWorth: providedNw,
  projection: providedProjection,
}: {
  state: FireOSState;
  netWorth?: TotalNetWorthKPI;
  projection?: RetirementProjection;
}) {
  const netWorth = providedNw ?? totalNetWorth(state);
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
  const label =
    projection.status === 'projected'
      ? 'On track under assumptions'
      : projection.status === 'already-retired'
        ? 'Already retired'
        : projection.status === 'unreachable'
          ? 'Shortfall under assumptions'
          : 'Not yet projected';
  const detail =
    projection.requiredCorpusAtRetirement !== null
      ? `Eligible ${formatCurrency(projection.corpus.netFireEligibleCorpus, 0)} · Required ${formatCurrency(projection.requiredCorpusAtRetirement, 0)}`
      : netWorth.valuation.hasUnknownValues
        ? 'Refresh stale or missing valuations'
        : 'Set positive monthly expenses to project';
  return (
    <Card className="flex h-full flex-col gap-1.5">
      <p className="text-xs font-medium text-(--color-muted-foreground)">Retirement outlook</p>
      <p className="font-(--font-display) text-lg font-bold tracking-tight text-(--color-foreground)">{label}</p>
      <p className="text-sm text-(--color-muted-foreground) tabular-nums">{detail}</p>
      <p className="mt-auto text-xs text-(--color-muted-foreground) tabular-nums">
        Estimate only · {Math.round(assumptions.expectedReturn * 100)}% return, {Math.round(assumptions.inflation * 100)}% inflation,{' '}
        {Math.round(assumptions.withdrawalRate * 100)}% withdrawal
        {projection.uncertainty === 'insufficient-data' ? ' · partial data' : ''}
      </p>
    </Card>
  );
}

/** Shared emergency-liquidity and allocation-drift result, kept read-only. */
export function SafetyReadinessCard({
  state,
  safety: providedSafety,
}: {
  state: FireOSState;
  safety?: PortfolioSafetyReport;
}) {
  const report = providedSafety ?? portfolioSafetyReport(state);
  const runway =
    report.liquidity.runwayMonths === null ? 'No runway data' : `${Math.floor(report.liquidity.runwayMonths)} months`;
  const crash =
    report.crash.status === 'available'
      ? `Crash fund ${formatCurrency(report.crash.crashFund ?? 0, 0)}`
      : 'Crash deployment unavailable';
  const drift =
    report.allocation.status === 'available'
      ? report.allocation.recommendations.length > 0
        ? `${report.allocation.recommendations.length} drift action(s)`
        : 'Within target bands'
      : 'Allocation data incomplete';
  return (
    <Card className="flex h-full flex-col gap-1.5">
      <p className="text-xs font-medium text-(--color-muted-foreground)">Safety runway</p>
      <p className="font-(--font-display) text-lg font-bold tracking-tight text-(--color-foreground)">{runway}</p>
      <p className="text-sm text-(--color-muted-foreground) tabular-nums">
        {crash} · {drift}
      </p>
      <p className="mt-auto text-xs text-(--color-muted-foreground)">Preserves a 12-month reserve; recommendations only.</p>
    </Card>
  );
}

const ASSET_CLASSES = [
  ['mf', 'Mutual Funds'],
  ['sip', 'SIPs'],
  ['fd', 'Fixed Deposits'],
  ['epf', 'EPF'],
  ['bonds', 'Bonds'],
  ['esop', 'ESOP'],
  ['demat', 'Equity (Demat)'],
  ['otherHoldings', 'Other Holdings'],
] as const;

function SummaryStat({ label, value }: { label: string; value: string }) {
  return (
    <Card className="flex flex-col gap-1">
      <p className="text-xs font-semibold text-(--color-muted-foreground)">{label}</p>
      <p className="text-lg font-bold tabular-nums text-(--color-foreground)">{value}</p>
    </Card>
  );
}

function ProgressBar({ percent, label }: { percent: number; label: string }) {
  const value = Math.min(Math.max(percent, 0), 100);
  return (
    <Card className="flex flex-col gap-2">
      <p className="text-xs font-semibold text-(--color-muted-foreground)">{label}</p>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuenow={Math.round(value)}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-2 w-full overflow-hidden rounded-full bg-(--color-muted)"
      >
        <div className="h-full rounded-full bg-(--color-accent)" style={{ width: `${value}%` }} />
      </div>
      <p className="text-xs text-(--color-muted-foreground)">{percent.toFixed(0)}%</p>
    </Card>
  );
}

function GoalProgressCard({ goal, today }: { goal: Goal; today: string }) {
  let progress: ReturnType<typeof calculateGoalProgress>;
  try {
    progress = calculateGoalProgress({
      currentCorpus: goal.currentAmount,
      targetCorpus: goal.targetToday,
      currentDate: today,
      sipStartDate: goal.targetDate,
    });
  } catch {
    // Missing or malformed target date: skip this goal rather than crash the dashboard.
    return null;
  }
  const statusText =
    progress.status === 'planning'
      ? goal.monthlyContribution
        ? `SIP ₹${goal.monthlyContribution.toLocaleString('en-IN')}/mo • starts in ${Math.round(progress.yearsUntilStart)} years`
        : `Starts in ${Math.round(progress.yearsUntilStart)} years`
      : progress.status === 'in_progress'
        ? 'Funding in progress'
        : 'Target reached';
  return (
    <Card className="flex flex-col gap-2">
      <p className="text-xs font-semibold text-(--color-muted-foreground)">{goal.name}</p>
      <div
        role="progressbar"
        aria-label={`${goal.name} progress`}
        aria-valuenow={Math.round(progress.percentage)}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-2 w-full overflow-hidden rounded-full bg-(--color-muted)"
      >
        <div
          className="h-full rounded-full bg-(--color-warning)"
          style={{ width: `${Math.min(progress.percentage, 100)}%` }}
        />
      </div>
      <div className="flex justify-between text-xs text-(--color-muted-foreground)">
        <span>{`${formatCurrency(goal.currentAmount, 0)} / ${formatCurrency(goal.targetToday, 0)}`}</span>
        <span>
          {progress.remainingAmount > 0
            ? `${formatCurrency(progress.remainingAmount, 0)} remaining`
            : 'Target achieved'}
        </span>
      </div>
      <p className="text-xs text-(--color-muted-foreground)">{statusText}</p>
    </Card>
  );
}

/** Progress cards for each user-defined planning goal. */
function GoalCards({ state }: { state: FireOSState }) {
  if (state.goals.length === 0) return null;
  const today = localISODate();
  return (
    <>
      {state.goals.map((goal) => (
        <GoalProgressCard key={goal.id} goal={goal} today={today} />
      ))}
    </>
  );
}

/** Asset-class bento, FI progress bar and planning goals. */
export function PortfolioSummary({ state }: { state: FireOSState }) {
  const { breakdown } = totalNetWorth(state);
  const fi = fiProgress(state);

  return (
    <section aria-labelledby="portfolio-summary-heading" className="flex flex-col gap-4">
      <h2
        id="portfolio-summary-heading"
        className="text-lg font-bold tracking-tight text-(--color-foreground)"
      >
        Portfolio Summary
      </h2>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Card className="col-span-2 flex flex-col gap-1">
          <p className="text-xs font-semibold text-(--color-muted-foreground)">Total Corpus</p>
          <p className="text-xl font-bold tabular-nums text-(--color-foreground)">
            {formatCurrency(fi.currentCorpus, 0)}
          </p>
        </Card>
        <SummaryStat label="FI Target" value={fi.targetSet ? formatCurrency(fi.fiTarget ?? 0, 0) : 'Not set'} />
        <SummaryStat label="Annual Expenses" value={formatCurrency((state.profile.monthlyExpenses || 0) * 12, 0)} />
        <SummaryStat label="Monthly Buffer" value={formatCurrency(state.profile.monthlyExpenses || 0, 0)} />
        {ASSET_CLASSES.map(([key, label]) => (
          <SummaryStat key={key} label={label} value={formatCurrency(breakdown[key], 0)} />
        ))}
      </div>
      <ProgressBar percent={fi.progressPercent} label="Financial Independence Progress" />
      <GoalCards state={state} />
    </section>
  );
}
