/** Core calculators: Crash Protocol, Tax Planner (LTCG & 80C), and SWP Scheduler. */
import { useMemo, useState } from 'react';
import { appState } from '@/lib/appState';
import { formatCurrency } from '@/lib/formatters';
import { persistPortfolioState } from '@/lib/storage';
import { analyzeCrashProtocol, portfolioSafetyReport } from '@/modules/financial-safety/safety-engine';
import { calculateLTCGHarvestPlan } from '@/modules/calculators/tax/ltcg-planner';
import { CURRENT_INDIAN_CAPITAL_GAINS_RULES } from '@/modules/calculators/tax/tax-lot-engine';
import { calculateMonthlyWithdrawal } from '@/modules/calculators/swp-scheduler';
import { totalNetWorth } from '@/modules/dashboard/kpis';
import { usePortfolioSaved } from '@/app/providers';
import {
  Alert,
  Button,
  Card,
  CardBody,
  CardHeader,
  CardTitle,
  Input,
  MetricRow,
  Progress,
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableNumericCell,
  TableRow,
} from '@/app/ui';
import { showToast } from '@/modules/ui/Toast';

export function CrashProtocolPanel() {
  usePortfolioSaved();
  const safety = useMemo(() => portfolioSafetyReport(appState), [appState._lastSavedAt]);
  const [customDrawdown, setCustomDrawdown] = useState<string>(
    safety.marketDrawdownPercent !== null ? String(safety.marketDrawdownPercent.toFixed(1)) : '15',
  );
  const [reserveMonths, setReserveMonths] = useState<number>(12);
  const [capPercent, setCapPercent] = useState<number>(50);

  const drawdown = Math.min(90, Math.max(0, parseFloat(customDrawdown) || 0));
  const analysis = useMemo(
    () =>
      analyzeCrashProtocol({
        liquidity: safety.liquidity,
        currentDrawdownPercent: drawdown,
        reserveMonths,
        cumulativeCapPercent: capPercent,
        levels: [
          { drawdownTriggerPercent: 10, deploymentPercent: 10 },
          { drawdownTriggerPercent: 20, deploymentPercent: 20 },
          { drawdownTriggerPercent: 30, deploymentPercent: 30 },
          { drawdownTriggerPercent: 40, deploymentPercent: 40 },
        ],
      }),
    [safety.liquidity, drawdown, reserveMonths, capPercent],
  );

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Drawdown assumptions</CardTitle>
        </CardHeader>
        <CardBody className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-1">
            <label htmlFor="crash-drawdown" className="text-xs font-medium text-(--color-foreground)">
              Simulated drawdown (%)
            </label>
            <Input
              id="crash-drawdown"
              type="number"
              min="0"
              max="90"
              step="1"
              value={customDrawdown}
              onChange={(e) => setCustomDrawdown(e.target.value)}
            />
            {safety.marketDrawdownPercent !== null && (
              <p className="text-[11px] text-(--color-muted-foreground) tabular-nums">
                Current Nifty drawdown: {safety.marketDrawdownPercent.toFixed(1)}%
              </p>
            )}
          </div>
          <div className="space-y-1">
            <label htmlFor="crash-reserve" className="text-xs font-medium text-(--color-foreground)">
              Protected reserve (months)
            </label>
            <Input
              id="crash-reserve"
              type="number"
              min="3"
              max="36"
              step="1"
              value={reserveMonths}
              onChange={(e) => setReserveMonths(Math.max(0, parseInt(e.target.value, 10) || 0))}
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="crash-cap" className="text-xs font-medium text-(--color-foreground)">
              Cumulative deploy cap (%)
            </label>
            <Input
              id="crash-cap"
              type="number"
              min="10"
              max="100"
              step="5"
              value={capPercent}
              onChange={(e) => setCapPercent(Math.min(100, Math.max(0, parseFloat(e.target.value) || 0)))}
            />
          </div>
        </CardBody>
      </Card>

      {analysis.status !== 'available' && (
        <Alert type="warning">
          {analysis.reason === 'liquidity-missing'
            ? 'Set monthly expenses and cash/FD holdings in Profile to compute your deployable crash fund.'
            : 'Some liquidity or market inputs are incomplete. Estimates below are illustrative.'}
        </Alert>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MetricRow
          label="Accessible cash"
          value={safety.liquidity.accessibleValue !== null ? formatCurrency(safety.liquidity.accessibleValue, 0) : '—'}
          context={safety.liquidity.runwayMonths !== null ? `${safety.liquidity.runwayMonths.toFixed(1)} mo runway` : 'Set expenses'}
        />
        <MetricRow
          label="Protected reserve"
          value={analysis.reserveAmount !== null ? formatCurrency(analysis.reserveAmount, 0) : '—'}
          context={`${reserveMonths} months untouched`}
        />
        <MetricRow
          label="Deployable crash fund"
          value={analysis.crashFund !== null ? formatCurrency(analysis.crashFund, 0) : '—'}
          context="Above reserve floor"
        />
        <MetricRow
          label="Max cumulative deploy"
          value={analysis.cumulativeCap !== null ? formatCurrency(analysis.cumulativeCap, 0) : '—'}
          context={`${capPercent}% cap`}
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Deployment ladder</CardTitle>
        </CardHeader>
        <CardBody className="p-0">
          <Table>
            <TableHead>
              <TableRow>
                <TableHeaderCell>Trigger drawdown</TableHeaderCell>
                <TableHeaderCell align="right">Tranche %</TableHeaderCell>
                <TableHeaderCell align="right">Deploy amount</TableHeaderCell>
                <TableHeaderCell align="right">Cumulative</TableHeaderCell>
                <TableHeaderCell>Status</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {analysis.levels.map((level) => (
                <TableRow key={level.drawdownTriggerPercent}>
                  <TableCell className="font-mono tabular-nums">-{level.drawdownTriggerPercent}%</TableCell>
                  <TableNumericCell>{level.deploymentPercent}%</TableNumericCell>
                  <TableNumericCell>{level.amount !== null ? formatCurrency(level.amount, 0) : '—'}</TableNumericCell>
                  <TableNumericCell>{level.cumulativeAmount !== null ? formatCurrency(level.cumulativeAmount, 0) : '—'}</TableNumericCell>
                  <TableCell>
                    <StatusBadge variant={level.eligible ? 'positive' : 'neutral'}>
                      {level.eligible ? 'Triggered' : 'Standby'}
                    </StatusBadge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardBody>
      </Card>
    </div>
  );
}

export function TaxPlannerPanel() {
  usePortfolioSaved();
  const [harvestTarget, setHarvestTarget] = useState<string>(
    String(appState.taxCalendar?.harvestTarget ?? CURRENT_INDIAN_CAPITAL_GAINS_RULES.section112aExemption),
  );
  const [used80C, setUsed80C] = useState<string>('0');

  const parsedTarget = Math.max(0, parseFloat(harvestTarget) || 0);
  const plan = useMemo(() => {
    const temp = {
      ...appState,
      taxCalendar: { ...appState.taxCalendar, harvestTarget: parsedTarget },
    };
    return calculateLTCGHarvestPlan(temp);
  }, [parsedTarget, appState._lastSavedAt]);

  const limit80C = 150000;
  const used80CVal = Math.max(0, parseFloat(used80C) || 0);
  const remaining80C = Math.max(0, limit80C - used80CVal);
  const pct80C = Math.min(100, Math.round((used80CVal / limit80C) * 100));

  const saveHarvestTarget = () => {
    appState.taxCalendar = { ...appState.taxCalendar, harvestTarget: parsedTarget };
    persistPortfolioState(appState);
    showToast('Harvest target saved.', 2500);
  };

  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MetricRow label="Eligible LTCG gains" value={formatCurrency(plan.totalLtcgGains, 0)} context={`Rule: ${plan.taxRuleVersion}`} />
        <MetricRow label="Remaining exemption" value={formatCurrency(plan.remainingLimit, 0)} context={`Target: ${formatCurrency(parsedTarget, 0)}`} />
        <MetricRow label="Recommended harvest" value={formatCurrency(plan.totalRecommendedHarvest, 0)} context="Units value to switch" />
        <MetricRow label="Data quality" value={plan.dataQuality} context={plan.financialYear ?? 'FY current'} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>LTCG harvest settings</CardTitle>
          </CardHeader>
          <CardBody className="flex flex-wrap items-end gap-3">
            <div className="min-w-[180px] flex-1 space-y-1">
              <label htmlFor="tax-harvest-target" className="text-xs font-medium text-(--color-foreground)">
                Annual tax-free harvest target (₹)
              </label>
              <Input
                id="tax-harvest-target"
                type="number"
                min="0"
                step="5000"
                value={harvestTarget}
                onChange={(e) => setHarvestTarget(e.target.value)}
              />
            </div>
            <Button variant="secondary" onClick={saveHarvestTarget}>
              Save target
            </Button>
          </CardBody>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Section 80C headroom</CardTitle>
          </CardHeader>
          <CardBody className="space-y-3">
            <div className="space-y-1">
              <label htmlFor="tax-80c-used" className="text-xs font-medium text-(--color-foreground)">
                Amount utilized this FY (out of ₹1,50,000)
              </label>
              <Input
                id="tax-80c-used"
                type="number"
                min="0"
                max="150000"
                step="5000"
                value={used80C}
                onChange={(e) => setUsed80C(e.target.value)}
              />
            </div>
            <Progress value={pct80C} label="Section 80C used" />
            <p className="text-xs text-(--color-muted-foreground) tabular-nums">
              Remaining headroom: <strong className="text-(--color-foreground)">{formatCurrency(remaining80C, 0)}</strong> ({pct80C}% used)
            </p>
          </CardBody>
        </Card>
      </div>

      {plan.assumptions.length > 0 && (
        <Alert type="info">
          <ul className="list-disc space-y-0.5 pl-4 text-xs">
            {plan.assumptions.map((note, i) => (
              <li key={i}>{note}</li>
            ))}
          </ul>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Fund-by-fund harvest recommendations</CardTitle>
        </CardHeader>
        <CardBody className="p-0">
          {plan.recommendations.length === 0 ? (
            <p className="p-6 text-sm text-(--color-muted-foreground)">
              Add SIP holdings with start dates and fresh NAVs in Profile or Portfolio to compute LTCG harvest lots.
            </p>
          ) : (
            <Table>
              <TableHead>
                <TableRow>
                  <TableHeaderCell>Fund</TableHeaderCell>
                  <TableHeaderCell align="right">Long-term value</TableHeaderCell>
                  <TableHeaderCell align="right">LTCG gain</TableHeaderCell>
                  <TableHeaderCell align="right">Harvest units</TableHeaderCell>
                  <TableHeaderCell align="right">Harvest amount</TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {plan.recommendations.map((rec) => (
                  <TableRow key={rec.fundKey}>
                    <TableCell className="font-medium">{rec.fundName || rec.fundKey}</TableCell>
                    <TableNumericCell>{formatCurrency(rec.longTermValue, 0)}</TableNumericCell>
                    <TableNumericCell>{formatCurrency(rec.ltcgGains, 0)}</TableNumericCell>
                    <TableNumericCell>{rec.recommendedHarvestUnits.toFixed(2)}</TableNumericCell>
                    <TableNumericCell>{formatCurrency(rec.recommendedHarvestAmount, 0)}</TableNumericCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardBody>
      </Card>
    </div>
  );
}

export function SwpSchedulerPanel() {
  usePortfolioSaved();
  const nw = useMemo(() => totalNetWorth(appState).netWorth, [appState._lastSavedAt]);
  const [corpus, setCorpus] = useState<string>(String(Math.round(nw || appState.profile.fiTarget || 20000000)));
  const [monthlyPayout, setMonthlyPayout] = useState<string>(
    String(appState.swpSchedule?.monthlyAmount || appState.profile.monthlyExpenses || 60000),
  );
  const [annualReturn, setAnnualReturn] = useState<string>('8');
  const [inflation, setInflation] = useState<string>('6');
  const [years, setYears] = useState<string>('30');

  const livePlan = useMemo(
    () =>
      calculateMonthlyWithdrawal({
        ...appState,
        swpSchedule: {
          ...appState.swpSchedule,
          enabled: true,
          monthlyAmount: Math.max(0, parseFloat(monthlyPayout) || 0),
        },
      }),
    [monthlyPayout, appState._lastSavedAt],
  );

  const projection = useMemo(() => {
    const start = Math.max(0, parseFloat(corpus) || 0);
    const payout0 = Math.max(0, parseFloat(monthlyPayout) || 0);
    const ret = (parseFloat(annualReturn) || 0) / 100;
    const inf = (parseFloat(inflation) || 0) / 100;
    const horizon = Math.min(60, Math.max(1, parseInt(years, 10) || 30));
    const swr = start > 0 ? ((payout0 * 12) / start) * 100 : 0;

    let balance = start;
    let annualWithdrawal = payout0 * 12;
    let depletedYear: number | null = null;
    const rows: Array<{ year: number; withdrawal: number; endingBalance: number }> = [];

    for (let y = 1; y <= horizon; y += 1) {
      balance = balance * (1 + ret) - annualWithdrawal;
      if (balance <= 0 && depletedYear === null) {
        depletedYear = y;
        balance = 0;
      }
      if (y === 1 || y % 5 === 0 || y === horizon || y === depletedYear) {
        rows.push({ year: y, withdrawal: annualWithdrawal, endingBalance: Math.max(0, balance) });
      }
      annualWithdrawal *= 1 + inf;
    }

    return { swr, rows, depletedYear, finalBalance: Math.max(0, balance), horizon };
  }, [corpus, monthlyPayout, annualReturn, inflation, years]);

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>SWP sustainability inputs</CardTitle>
        </CardHeader>
        <CardBody className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <div className="space-y-1">
            <label htmlFor="swp-corpus" className="text-xs font-medium text-(--color-foreground)">Starting corpus (₹)</label>
            <Input id="swp-corpus" type="number" min="0" step="100000" value={corpus} onChange={(e) => setCorpus(e.target.value)} />
          </div>
          <div className="space-y-1">
            <label htmlFor="swp-monthly" className="text-xs font-medium text-(--color-foreground)">Monthly payout (₹)</label>
            <Input id="swp-monthly" type="number" min="0" step="5000" value={monthlyPayout} onChange={(e) => setMonthlyPayout(e.target.value)} />
          </div>
          <div className="space-y-1">
            <label htmlFor="swp-return" className="text-xs font-medium text-(--color-foreground)">Annual return (%)</label>
            <Input id="swp-return" type="number" min="0" max="25" step="0.5" value={annualReturn} onChange={(e) => setAnnualReturn(e.target.value)} />
          </div>
          <div className="space-y-1">
            <label htmlFor="swp-inflation" className="text-xs font-medium text-(--color-foreground)">Inflation (%)</label>
            <Input id="swp-inflation" type="number" min="0" max="15" step="0.5" value={inflation} onChange={(e) => setInflation(e.target.value)} />
          </div>
          <div className="space-y-1">
            <label htmlFor="swp-years" className="text-xs font-medium text-(--color-foreground)">Horizon (years)</label>
            <Input id="swp-years" type="number" min="5" max="60" step="1" value={years} onChange={(e) => setYears(e.target.value)} />
          </div>
        </CardBody>
      </Card>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MetricRow
          label="Initial SWR"
          value={`${projection.swr.toFixed(2)}%`}
          context={projection.swr <= 4 ? 'Within 4% guideline' : 'Above 4% guideline'}
        />
        <MetricRow
          label="Status"
          value={projection.depletedYear === null ? 'Sustainable' : `Depletes Yr ${projection.depletedYear}`}
          context={`${projection.horizon}-year test`}
        />
        <MetricRow
          label="Ending balance"
          value={formatCurrency(projection.finalBalance, 0)}
          context={`After ${projection.horizon} yrs`}
        />
        <MetricRow
          label="Live fund liquidity"
          value={livePlan.status === 'ready' ? 'Ready' : livePlan.status}
          context={livePlan.reason ?? `${Object.keys(livePlan.redemption).length} fund(s)`}
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Projected withdrawal milestones</CardTitle>
        </CardHeader>
        <CardBody className="p-0">
          <Table>
            <TableHead>
              <TableRow>
                <TableHeaderCell>Year</TableHeaderCell>
                <TableHeaderCell align="right">Annual payout (inflation-adj.)</TableHeaderCell>
                <TableHeaderCell align="right">Ending corpus</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {projection.rows.map((row) => (
                <TableRow key={row.year}>
                  <TableCell className="font-mono tabular-nums">Year {row.year}</TableCell>
                  <TableNumericCell>{formatCurrency(row.withdrawal, 0)}</TableNumericCell>
                  <TableNumericCell>{formatCurrency(row.endingBalance, 0)}</TableNumericCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardBody>
      </Card>
    </div>
  );
}
