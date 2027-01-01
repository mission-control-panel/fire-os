/**
 * Dashboard route.
 *
 * `Dashboard` is presentational: it renders KPI, trust, widget and chart cards
 * from a state snapshot plus benchmark history, so it can be rendered
 * deterministically (and statically) in tests. `DashboardRoute` supplies the
 * shared `appState`, kicks off the coalesced NAV/FX + benchmark refresh once on
 * mount, and re-renders on portfolio saves and market-refresh transitions —
 * the React replacement for the legacy `renderDashboard` + auto-refresh wiring.
 */
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { appState } from '../../../lib/appState';
import { createFeatureContext } from '../../../core/feature-context';
import { marketRefreshStatusStore } from '../../../core/stores';
import { refreshStaleData } from '../../../modules/dashboard';
import { fiProgress, totalNetWorth } from '../../../modules/dashboard/kpis';
import { portfolioSafetyReport } from '../../../modules/financial-safety/safety-engine';
import { projectDefaultRetirement } from '../../../modules/retirement/retirement-engine';
import { resolveAssumptions } from '../../../types/portfolio';
import { useStore } from '../../hooks/use-store';
import { usePortfolioSaved } from '../../providers';
import type { HistoricalSeries } from '../../../types/api';
import type { FireOSState } from '../../../types/state';
import { BenchmarkCard, CompositionCard, FiGoalCard, NetWorthTrendCard } from './charts';
import { KpiRow, RetirementReadinessCard, SafetyReadinessCard } from './kpi-cards';
import { FireNarrativeWidget } from './fire-narrative-widget';
import { CrashAlertBanner, DataTrustPanel } from './trust-panel';
import {
  AnalyticsSummary,
  BudgetSummary,
  CashflowSummary,
  DipAlertBanner,
  ExpenseTracker,
  FundVerdictsCard,
  NextActionsWidget,
  RemindersPreview,
  SwpScheduleWidget,
  TaxOptimizationWidget,
} from './widgets';

export function Dashboard({
  state,
  history,
}: {
  state: FireOSState;
  history: HistoricalSeries | null;
}) {
  const swpEnabled = state.swpSchedule.enabled;
  const revision = state._lastSavedAt ?? '';

  const metrics = useMemo(() => {
    const netWorth = totalNetWorth(state);
    const fi = fiProgress(state);
    const safety = portfolioSafetyReport(state);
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
    return { netWorth, fi, safety, projection };
  }, [state, revision]);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="font-(--font-display) text-[28px] leading-tight font-bold tracking-tight text-(--color-foreground)">
          Your financial picture
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-(--color-muted-foreground)">
          Net worth and readiness at a glance — everything below updates from your saved portfolio.
        </p>
      </div>
      <CrashAlertBanner />
      <DipAlertBanner state={state} />
      {(!state.profile.monthlyIncome || !state.profile.monthlyExpenses || Object.keys(state.sip).length + Object.keys(state.mf).length === 0) ? (
        <div className="rounded-lg border border-(--color-border) bg-(--color-surface-raised) p-4 text-sm">
          <p className="font-semibold text-(--color-foreground)">Get started in 3 steps</p>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-(--color-muted-foreground)">
            <li>Add monthly income and expenses in <Link className="font-semibold text-(--color-primary) underline underline-offset-2" to="/profile">Profile</Link>.</li>
            <li>Import your CAS PDF in Profile → Data Management (scheme codes fill automatically).</li>
            <li>Add a goal in <Link className="font-semibold text-(--color-primary) underline underline-offset-2" to="/goals">Goals</Link> to track progress.</li>
          </ol>
        </div>
      ) : null}
      <DataTrustPanel state={state} />
      <KpiRow state={state} netWorth={metrics.netWorth} fi={metrics.fi} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <RetirementReadinessCard state={state} netWorth={metrics.netWorth} projection={metrics.projection} />
        <SafetyReadinessCard state={state} safety={metrics.safety} />
      </div>
      <FireNarrativeWidget
        state={state}
        netWorth={metrics.netWorth}
        fi={metrics.fi}
        projection={metrics.projection}
      />
      <NextActionsWidget state={state} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <CashflowSummary state={state} />
        <BudgetSummary state={state} />
        <AnalyticsSummary state={state} />
        <FundVerdictsCard state={state} />
        <RemindersPreview state={state} />
        <ExpenseTracker state={state} />
      </div>

      {swpEnabled ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <SwpScheduleWidget state={state} />
          <TaxOptimizationWidget state={state} />
        </div>
      ) : null}

      <div className="grid min-w-0 grid-cols-1 gap-4 xl:grid-cols-2">
        <CompositionCard state={state} />
        <FiGoalCard state={state} />
        <NetWorthTrendCard state={state} />
        <BenchmarkCard history={history} />
      </div>
    </div>
  );
}

/** Refresh held-fund NAVs/FX and fetch benchmark history in parallel. */
async function refreshMarketData(): Promise<HistoricalSeries | null> {
  const context = createFeatureContext();
  const [history] = await Promise.all([
    context.ports.marketData.fetchNiftyHistory().catch(() => null),
    refreshStaleData(context).catch(() => undefined),
  ]);
  return history;
}

/** Route entry: wires the shared state, one-shot market refresh and saves. */
export function DashboardRoute() {
  // Re-render on portfolio saves and on market-refresh transitions so KPI
  // values reflect freshly fetched NAVs without an imperative repaint.
  usePortfolioSaved();
  useStore(marketRefreshStatusStore);

  const [history, setHistory] = useState<HistoricalSeries | null>(null);

  useEffect(() => {
    let cancelled = false;
    void refreshMarketData().then((result) => {
      if (!cancelled) setHistory(result);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return <Dashboard state={appState} history={history} />;
}
