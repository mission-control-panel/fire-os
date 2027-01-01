/**
 * Dashboard side widgets: annual cashflow, SWP schedule, tax calendar
 * and the SWP expense tracker.
 *
 * These are the React replacements for the `render*Widget` HTML from the legacy
 * dashboard. They read the shared `appState` directly and persist through the
 * same portfolio repository, so a save re-renders every `usePortfolioSaved`
 * consumer without an imperative repaint.
 */
import { useEffect, useState } from 'react';
import { Button, Card, CardTitle, Dialog, FieldLabel, Input, Select, SelectItem } from '../../ui';
import { formatCurrency, localISODate, localISOMonth } from '../../../lib/formatters';
import { addExpense, budgetVsActual, calculateExpenseRate, DEFAULT_EXPENSE_CATEGORIES, expenseByCategory, type Expense } from '../../../modules/trackers/expense-tracker';
import { analyticsHoldingsFromState, diversificationScore, fundVerdicts } from '../../../modules/analytics/verdicts';
import { concentration, currencyExposure, expenseRatio, sectorExposure } from '../../../modules/analytics/investment-analytics';
import { evaluateDip } from '../../../modules/analytics/dip-alert';
import { generateReminders } from '../../../modules/plan/reminders';
import { generateActionItems } from '../../../modules/plan/action-engine';
import { showToast } from '../../../modules/ui/Toast';
import { createPortfolioRepository } from '../../../core/persistence/portfolio-repository';
import type { FireOSState } from '../../../types/state';

const EXPENSE_CATEGORIES = DEFAULT_EXPENSE_CATEGORIES;

function StatRow({ label, value, valueClass }: { label: string; value: string; valueClass?: string }) {
  return (
    <div className="flex justify-between gap-4 text-sm">
      <span className="text-(--color-muted-foreground)">{label}</span>
      <span className={valueClass ?? 'text-(--color-foreground)'}>{value}</span>
    </div>
  );
}

/** Annual income vs expenses with savings rate; parity with the legacy card. */
export function CashflowSummary({ state }: { state: FireOSState }) {
  const annualIncome = (state.profile.monthlyIncome || 0) * 12;
  const annualExpenses = (state.profile.monthlyExpenses || 0) * 12;

  if (!annualIncome) {
    return (
      <Card>
        <p className="text-sm text-(--color-muted-foreground)">
          Add your monthly income in the Profile tab to see your annual cashflow.
        </p>
      </Card>
    );
  }

  const surplus = annualIncome - annualExpenses;
  const savingsRate = annualIncome > 0 ? (surplus / annualIncome) * 100 : 0;

  return (
    <Card className="flex flex-col gap-2">
      <CardTitle>Annual Cashflow</CardTitle>
      <StatRow label="Income (post-tax estimate)" value={formatCurrency(annualIncome, 0)} />
      <StatRow label="Expenses" value={formatCurrency(annualExpenses, 0)} />
      <StatRow
        label="Surplus"
        value={formatCurrency(surplus, 0)}
        valueClass={surplus >= 0 ? 'font-mono tabular-nums text-(--color-status-positive)' : 'font-mono tabular-nums text-(--color-status-danger)'}
      />
      <StatRow label="Savings Rate" value={`${savingsRate.toFixed(0)}%`} />
    </Card>
  );
}

/** SWP start date and monthly amount; rendered only when the schedule is on. */
export function SwpScheduleWidget({ state }: { state: FireOSState }) {
  const { swpSchedule } = state;
  return (
    <Card className="flex flex-col gap-2">
      <CardTitle>SWP Schedule</CardTitle>
      <StatRow label="Status" value="Active" />
      <StatRow label="Monthly Amount" value={formatCurrency(swpSchedule.monthlyAmount, 0)} />
      <StatRow label="Start Date" value={swpSchedule.startDate} />
    </Card>
  );
}

/** LTCG harvest target and last harvest date from the tax calendar. */
export function TaxOptimizationWidget({ state }: { state: FireOSState }) {
  const { taxCalendar } = state;
  return (
    <Card className="flex flex-col gap-2">
      <CardTitle>Tax Optimization</CardTitle>
      <StatRow label="LTCG Harvest Target" value={formatCurrency(taxCalendar.harvestTarget, 0)} />
      <StatRow label="Last Harvest" value={taxCalendar.lastLTCGHarvestDate || 'None'} />
    </Card>
  );
}

/** Concentration + diversification + sourced exposure over priced MF/SIP holdings. */
export function AnalyticsSummary({ state }: { state: FireOSState }) {
  const holdings = analyticsHoldingsFromState(state);
  if (holdings.length === 0) return null;
  const conc = concentration(holdings);
  const score = diversificationScore(conc.herfindahlIndex);
  const curr = currencyExposure(holdings);
  const sect = sectorExposure(holdings);
  const er = expenseRatio(holdings);
  const exposureText = (a: typeof curr) => (a.status === 'unavailable' ? 'Not yet priced' : a.rows.map((r) => `${r.label} ${r.percentage.toFixed(1)}%`).join(' • ') || 'No sourced values');
  return (
    <Card className="flex flex-col gap-2">
      <CardTitle>Portfolio Analytics</CardTitle>
      <StatRow label="Diversification score" value={score === null ? 'Not yet priced' : `${score}/100`} />
      <StatRow label="Top holding" value={conc.topHoldingId ? `${conc.topHoldingId} (${conc.topHoldingPercentage?.toFixed(1)}%)` : 'Not yet priced'} />
      <StatRow label="Currency" value={exposureText(curr)} />
      <StatRow label="Sector" value={exposureText(sect)} />
      <StatRow label="Weighted expense ratio" value={er.weightedExpenseRatio === null ? 'Insufficient data' : `${er.weightedExpenseRatio.toFixed(2)}%`} />
      <p className="text-xs text-(--color-muted-foreground)">Score = 100 × (1 − Herfindahl) over priced MF/SIP holdings. Higher = less concentrated. Missing sector/expense data is never guessed.</p>
    </Card>
  );
}

/** Deterministic fund verdicts with stated rules. */
export function FundVerdictsCard({ state }: { state: FireOSState }) {
  const report = fundVerdicts(state);
  if (report.rows.length === 0) return null;
  return (
    <Card className="flex flex-col gap-2">
      <CardTitle>Fund Verdicts</CardTitle>
      {report.rows.map((row) => (
        <div key={row.fund} className="flex flex-col gap-0.5">
          <StatRow label={row.fund} value={row.verdict} valueClass={row.verdict === 'SWITCH' ? 'text-(--color-destructive)' : row.verdict === 'WATCH' ? 'text-(--color-warning)' : 'text-(--color-accent)'} />
          <p className="text-xs text-(--color-muted-foreground)">{row.reasons.join(' ')}</p>
        </div>
      ))}
      <p className="text-xs text-(--color-muted-foreground)">{report.rules.join(' ')}</p>
    </Card>
  );
}

/** Monthly-baseline dip banner (reads/writes localStorage safely inside useEffect). */
export function DipAlertBanner({ state }: { state: FireOSState }) {
  const level = state.niftyData?.level ?? state.niftyHigh ?? 0;
  const [alert, setAlert] = useState<{ dipPercent: number; baseline: number; current: number } | null>(null);

  useEffect(() => {
    if (!level || level <= 0) {
      setAlert(null);
      return;
    }
    let stored: { price: number; month: string } | null = null;
    try {
      const raw = localStorage.getItem('fire-os:nifty-month-baseline');
      if (raw) stored = JSON.parse(raw) as { price: number; month: string };
    } catch {
      stored = null;
    }
    const result = evaluateDip(stored, level);
    try {
      localStorage.setItem('fire-os:nifty-month-baseline', JSON.stringify(result.nextStored));
    } catch {
      // storage unavailable
    }
    setAlert(result.alert && result.alert.dipPercent >= 3 ? result.alert : null);
  }, [level]);

  if (!alert) return null;
  return (
    <Card className="flex flex-col gap-1">
      <CardTitle>Nifty dip this month</CardTitle>
      <p className="text-sm text-(--color-muted-foreground)">
        Down {alert.dipPercent.toFixed(1)}% from this month’s first level ({formatCurrency(alert.baseline, 0)} →{' '}
        {formatCurrency(alert.current, 0)}). Review your crash-protocol deployment levels in Calculators before acting.
      </p>
    </Card>
  );
}

/** Top next actions from the shared plan engine (same list as Plan page). */
export function NextActionsWidget({ state }: { state: FireOSState }) {
  const items = generateActionItems(state).filter((item) => !item.completed).slice(0, 3);
  if (items.length === 0) return null;
  return (
    <Card className="flex flex-col gap-2">
      <CardTitle>Next actions</CardTitle>
      {items.map((item) => (
        <div key={item.id} className="flex flex-col gap-0.5">
          <StatRow label={item.title} value={item.category} valueClass={item.priority === 'urgent' ? 'text-(--color-destructive)' : undefined} />
          <p className="text-xs text-(--color-muted-foreground)">{item.description}</p>
        </div>
      ))}
      <p className="text-xs text-(--color-muted-foreground)">Full list in Plan → Next Actions.</p>
    </Card>
  );
}

/** Upcoming derived reminders (next 5). */
export function RemindersPreview({ state }: { state: FireOSState }) {
  const reminders = generateReminders(state).slice(0, 5);
  if (reminders.length === 0) return null;
  return (
    <Card className="flex flex-col gap-2">
      <CardTitle>Upcoming</CardTitle>
      {reminders.map((r) => (
        <StatRow key={r.id} label={`${r.title} (${r.dueDate})`} value={r.amount !== undefined ? formatCurrency(r.amount, 0) : r.priority} valueClass={r.priority === 'overdue' ? 'text-(--color-destructive)' : r.priority === 'due-soon' ? 'text-(--color-warning)' : undefined} />
      ))}
      <p className="text-xs text-(--color-muted-foreground)">Full list with filters in Plan → Reminders.</p>
    </Card>
  );
}

/** Planned-vs-actual budget for the current month. */
export function BudgetSummary({ state }: { state: FireOSState }) {
  const month = localISOMonth();
  const rows = budgetVsActual(state.expenses ?? [], state.budgets ?? {}, month);
  if (rows.length === 0) return null;
  return (
    <Card className="flex flex-col gap-2">
      <CardTitle>Budget — {month}</CardTitle>
      {rows.map((row) => (
        <StatRow key={row.category} label={row.category} value={`${formatCurrency(row.actual, 0)} / ${formatCurrency(row.planned, 0)}`} valueClass={row.overBudget ? 'text-(--color-destructive)' : undefined} />
      ))}
      <p className="text-xs text-(--color-muted-foreground)">Set monthly targets in Profile → Budget. Variance = planned − actual.</p>
    </Card>
  );
}

/** SWP expense log with an add-expense dialog and running monthly average. */
export function ExpenseTracker({ state }: { state: FireOSState }) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState<string>('SWP');
  const [date, setDate] = useState(() => localISODate());
  const [error, setError] = useState<string | null>(null);
  const [filterCategory, setFilterCategory] = useState<string>('all');

  const expenses = state.expenses ?? [];
  const rate = calculateExpenseRate(expenses, state.swpSchedule.startDate);
  const categories = [...new Set([...EXPENSE_CATEGORIES, ...(state.expenseCategories ?? []), ...expenses.map((e) => e.category)])];
  const byCategory = expenseByCategory(expenses);
  const visible = filterCategory === 'all' ? expenses : expenses.filter((e) => e.category === filterCategory);

  const submit = () => {
    const parsed = Number.parseFloat(amount);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setError('Enter a valid positive amount');
      return;
    }
    const expense: Expense = { date, category, amount: parsed, linkedToSWP: category === 'SWP' };
    state.expenses = addExpense(expenses, expense);
    createPortfolioRepository().save(state);
    showToast('Expense added successfully', 3000, 'success');
    setAmount('');
    setError(null);
    setOpen(false);
  };

  return (
    <Card className="flex flex-col gap-2">
      <CardTitle>SWP Expense Tracking</CardTitle>
      {expenses.length === 0 ? (
        <p className="text-sm text-(--color-muted-foreground)">No expenses tracked yet.</p>
      ) : (
        <div className="flex flex-col gap-1">
          <StatRow label="Monthly Average" value={formatCurrency(rate.monthlyAverage, 0)} />
          <StatRow label="Months tracked" value={String(rate.totalMonths)} />
          {byCategory.map((row) => (
            <StatRow key={row.category} label={row.category} value={formatCurrency(row.total, 0)} />
          ))}
          <div className="flex flex-col gap-1 pt-1">
            <FieldLabel htmlFor="expense-filter">Filter by category</FieldLabel>
            <Select id="expense-filter" value={filterCategory} onValueChange={setFilterCategory} aria-label="Filter expenses by category">
              <SelectItem value="all">All categories ({expenses.length})</SelectItem>
              {categories.map((option) => (
                <SelectItem key={option} value={option}>
                  {option}
                </SelectItem>
              ))}
            </Select>
          </div>
          {visible.length > 0 && (
            <ul className="mt-2 divide-y divide-(--color-border) rounded-md border border-(--color-border)">
              {visible.slice(-5).reverse().map((exp, idx) => (
                <li key={`${exp.date}-${exp.category}-${idx}`} className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs">
                  <span className="truncate text-(--color-foreground)">
                    {exp.category} <span className="text-(--color-muted-foreground)">· {exp.date}</span>
                  </span>
                  <span className="shrink-0 font-mono font-medium tabular-nums text-(--color-foreground)">
                    {formatCurrency(exp.amount, 0)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <Button id="add-expense-btn" variant="primary" onClick={() => setOpen(true)}>
        Add Expense
      </Button>

      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setError(null);
        }}
        title="Add Expense"
        description="Log an SWP-linked expense."
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={submit}>
              Add
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <Input
            id="expense-amount"
            label="Amount (₹)"
            type="number"
            min="0"
            inputMode="decimal"
            placeholder="e.g. 5000"
            value={amount}
            error={error ?? undefined}
            onChange={(event) => setAmount(event.target.value)}
          />
          <div className="flex flex-col gap-1">
            <FieldLabel htmlFor="expense-category">Category</FieldLabel>
            <select
              id="expense-category"
              value={category}
              onChange={(event) => setCategory(event.target.value)}
              className="w-full cursor-pointer rounded-md border border-(--color-border) bg-(--color-surface) px-3 py-2 text-sm text-(--color-foreground) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-ring)"
            >
              {categories.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </div>
          <Input
            id="expense-date"
            label="Date"
            type="date"
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
        </div>
      </Dialog>
    </Card>
  );
}
