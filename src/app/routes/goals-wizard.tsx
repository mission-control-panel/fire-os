/** Goals route — create, edit, delete, and link assets to planning goals. */
import { useState } from 'react';
import { appState } from '../../lib/appState';
import { formatCurrency } from '../../lib/formatters';
import { persistPortfolioState } from '../../lib/storage';
import { usePortfolioSaved } from '../providers';
import {
  Alert,
  Button,
  Card,
  Dialog,
  EmptyState,
  Progress,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableNumericCell,
  TableRow,
} from '../ui';
import { GoalForm, type LinkableAsset } from './goal-form';
import type { Goal, GoalKind } from '../../types/state';
import { allocateGoalAssets, planGoal } from '../../modules/plan/goal-planning';
import { rdCurrentValue } from '../../modules/deposits/deposit-engine';

const KIND_LABELS: Record<GoalKind, string> = {
  fi: 'Financial Independence',
  home: 'Home',
  education: 'Education',
  marriage: 'Marriage',
  vehicle: 'Vehicle',
  custom: 'Custom',
};

function progressOf(goal: Goal): number {
  if (goal.targetToday <= 0) return 0;
  return Math.max(0, Math.min(100, (goal.currentAmount / goal.targetToday) * 100));
}

function monthsRemaining(targetDate: string): number | null {
  const match = /^(\d{4})-(\d{2})$/.exec(targetDate);
  if (!match) return null;
  const now = new Date();
  return (Number(match[1]) - now.getFullYear()) * 12 + (Number(match[2]) - now.getMonth());
}

export function GoalsRoute() {
  usePortfolioSaved();
  const goals = appState.goals ?? [];
  const [, force] = useState(0);
  const [editing, setEditing] = useState<Goal | null>(null);
  const [creating, setCreating] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Goal | null>(null);

  const dialogOpen = creating || editing !== null;
  const assetEntries: Array<[string, number]> = [];
  const linkableAssets: LinkableAsset[] = [];
  const addAsset = (kind: string, id: string, label: string, value: number) => {
    if (!Number.isFinite(value) || value <= 0) return;
    const key = `${kind}:${id}`;
    assetEntries.push([key, value]);
    linkableAssets.push({ id: key, label, value });
  };

  const currentNavValue = (schemeCode: string | undefined): number => {
    const nav = schemeCode ? appState.nav[schemeCode] : undefined;
    if (!nav || !Number.isFinite(nav.nav) || nav.nav <= 0 || nav.status === 'stale') return 0;
    const timestamp = Date.parse(nav.timestamp);
    if (!Number.isFinite(timestamp) || timestamp > Date.now() || Date.now() - timestamp > nav.ttl) return 0;
    return nav.nav;
  };

  Object.entries(appState.sip).forEach(([id, fund]) =>
    addAsset('sip', id, `SIP · ${fund.name || id}`, fund.units * currentNavValue(fund.schemeCode)),
  );
  Object.entries(appState.mf).forEach(([id, fund]) =>
    addAsset('mf', id, `MF · ${fund.name || id}`, fund.units * currentNavValue(fund.schemeCode)),
  );
  Object.entries(appState.fd).forEach(([id, h]) => addAsset('fd', id, `FD · ${h.bank || id}`, h.amount));
  Object.entries(appState.rd ?? {}).forEach(([id, h]) => addAsset('rd', id, `RD · ${h.bank || id}`, rdCurrentValue(h)));
  Object.entries(appState.epf).forEach(([id, h]) => addAsset('epf', id, `EPF · ${id}`, h.amount));
  Object.entries(appState.esop).forEach(([id, h]) => addAsset('esop', id, `ESOP · ${id}`, h.amount));
  Object.entries(appState.bonds).forEach(([id, h]) => addAsset('bonds', id, `Bond · ${id}`, h.amount));
  Object.entries(appState.demat).forEach(([id, h]) => addAsset('demat', id, `Stock · ${h.name || h.isin || id}`, h.currentValue));
  Object.entries(appState.otherHoldings).forEach(([id, h]) => addAsset('other', id, `Other · ${h.name || id}`, h.amount));
  (appState.gold?.sgb ?? []).forEach((g, idx) =>
    addAsset('gold', g.tranche || `sgb-${idx}`, `SGB · ${g.tranche || idx + 1}`, (g.grams || 0) * (g.purchasePricePerGram || 0)),
  );
  (appState.gold?.physical ?? []).forEach((g, idx) =>
    addAsset('gold', g.label || `phys-${idx}`, `Gold · ${g.label || idx + 1}`, g.purchasePrice ?? 0),
  );
  Object.entries(appState.govSchemes ?? {}).forEach(([id, h]) => addAsset('gov', id, `Govt · ${h.scheme || id}`, h.balance ?? 0));
  Object.entries(appState.retirementAccounts ?? {}).forEach(([id, h]) =>
    addAsset('ret', id, `Retirement · ${h.label || h.kind || id}`, h.balance ?? 0),
  );
  Object.entries(appState.realty ?? {}).forEach(([id, h]) => addAsset('realty', id, `Realty · ${h.name || id}`, h.currentValue ?? 0));

  const assetValues = Object.fromEntries(assetEntries);
  const allocation = allocateGoalAssets(goals, assetValues);

  const closeDialog = () => {
    setCreating(false);
    setEditing(null);
  };

  const handleSave = (goal: Goal) => {
    appState.goals = editing ? goals.map((g) => (g.id === goal.id ? goal : g)) : [...goals, goal];
    persistPortfolioState(appState);
    force((n) => n + 1);
    closeDialog();
  };

  const confirmDelete = () => {
    if (!deleteTarget) return;
    appState.goals = goals.filter((g) => g.id !== deleteTarget.id);
    persistPortfolioState(appState);
    force((n) => n + 1);
    setDeleteTarget(null);
  };

  return (
    <div className="flex max-w-5xl flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-(--font-display) text-[28px] leading-tight font-bold tracking-tight">Financial Goals</h1>
          <p className="mt-1 text-sm text-(--color-muted-foreground)">
            {goals.length === 0
              ? 'Define what you are saving towards and track how far along you are.'
              : `${goals.length} ${goals.length === 1 ? 'goal' : 'goals'} tracked against your corpus.`}
          </p>
        </div>
        <Button onClick={() => setCreating(true)}>Add goal</Button>
      </div>

      {goals.length === 0 ? (
        <EmptyState
          reason="No goals yet"
          benefit="A goal pairs a rupee target with a date, so FIRE OS can tell you whether your current savings rate gets you there."
        >
          <Button onClick={() => setCreating(true)}>Add your first goal</Button>
        </EmptyState>
      ) : (
        <>
          {allocation.duplicateAssetIds.length > 0 ? (
            <Alert type="info" title="Asset overlap">
              {allocation.duplicateAssetIds.length} linked asset{allocation.duplicateAssetIds.length === 1 ? '' : 's'} overlap between goals; priority order assigns each asset once.
            </Alert>
          ) : null}
          {allocation.invalidAssetIds.length > 0 ? (
            <Alert type="warning" title="Assets excluded">
              Some linked assets exceed the safe planning range and were excluded until their values are reviewed.
            </Alert>
          ) : null}
          <Card className="p-0">
            <Table className="min-w-[46rem]">
              <TableCaption>Savings goals, funding progress and time to target</TableCaption>
              <TableHead>
                <TableRow>
                  <TableHeaderCell>Goal</TableHeaderCell>
                  <TableHeaderCell className="w-56">Progress</TableHeaderCell>
                  <TableHeaderCell className="text-right">Target</TableHeaderCell>
                  <TableHeaderCell className="text-right">Saved</TableHeaderCell>
                  <TableHeaderCell className="text-right">Shortfall</TableHeaderCell>
                  <TableHeaderCell className="text-right">Time left</TableHeaderCell>
                  <TableHeaderCell className="w-24 text-right">Actions</TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {goals.map((goal) => {
                  const allocatedValue = allocation.allocatedByGoal[goal.id] ?? 0;
                  const planningGoal = allocatedValue > 0 ? { ...goal, currentAmount: goal.currentAmount + allocatedValue } : goal;
                  const plan = planGoal(planningGoal);
                  const displayedTarget = plan.targetAtDate || goal.targetToday;
                  const savedAmount = planningGoal.currentAmount;
                  const progress = displayedTarget > 0 ? Math.max(0, Math.min(100, (savedAmount / displayedTarget) * 100)) : progressOf(goal);
                  const shortfall = plan.status === 'missing-data' ? Math.max(0, goal.targetToday - savedAmount) : plan.shortfallAtDate;
                  const months = plan.status === 'missing-data' ? monthsRemaining(goal.targetDate) : plan.monthsRemaining;
                  const reached = progress >= 100;

                  return (
                    <TableRow key={goal.id}>
                      <TableCell scope="row">
                        <span className="font-medium">{goal.name}</span>
                        <span className="block text-xs text-(--color-muted-foreground)">
                          {KIND_LABELS[goal.kind]} · Priority {goal.priority} · {goal.riskBucket} risk
                        </span>
                        {allocatedValue > 0 ? (
                          <span className="block text-xs text-(--color-muted-foreground)">
                            Includes {formatCurrency(allocatedValue, 0)} of linked assets
                          </span>
                        ) : null}
                        <span className="block text-xs text-(--color-muted-foreground)">
                          {plan.status === 'missing-data'
                            ? 'Missing planning inputs'
                            : plan.status === 'reached'
                              ? 'Target covered'
                              : `${plan.status === 'underfunded' ? 'Needs' : 'Planned'} ${formatCurrency(plan.requiredMonthlyContribution ?? 0, 0)}/mo`}
                        </span>
                      </TableCell>

                      <TableCell>
                        <div className="flex items-center gap-2">
                          <Progress value={progress} label={`${goal.name} funding progress`} />
                          <span className="w-10 shrink-0 text-right font-mono text-xs tabular-nums text-(--color-muted-foreground)">
                            {Math.round(progress)}%
                          </span>
                        </div>
                      </TableCell>

                      <TableNumericCell>
                        <span>{formatCurrency(goal.targetToday)}</span>
                        {displayedTarget !== goal.targetToday ? (
                          <span aria-hidden="true" className="block text-xs text-(--color-muted-foreground)">
                            ~{formatCurrency(displayedTarget)} at target
                          </span>
                        ) : null}
                      </TableNumericCell>
                      <TableNumericCell>{formatCurrency(savedAmount)}</TableNumericCell>
                      <TableNumericCell>
                        {reached ? (
                          <span className="text-(--color-status-positive)">Reached</span>
                        ) : (
                          formatCurrency(shortfall)
                        )}
                      </TableNumericCell>
                      <TableNumericCell className="whitespace-nowrap">
                        {months === null ? 'No target date' : months <= 0 ? 'Due now' : `${months} mo`}
                      </TableNumericCell>

                      <TableCell className="text-right">
                        <div className="flex justify-end gap-2">
                          <Button size="sm" variant="secondary" onClick={() => setEditing(goal)}>
                            Edit
                          </Button>
                          <Button size="sm" variant="danger" onClick={() => setDeleteTarget(goal)}>
                            Delete
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </Card>
        </>
      )}

      <Dialog
        open={dialogOpen}
        onOpenChange={(open) => {
          if (!open) closeDialog();
        }}
        title={editing ? `Edit ${editing.name}` : 'New goal'}
        description="A target amount in today’s rupees and the month you need it by."
      >
        {dialogOpen ? (
          <GoalForm
            key={editing?.id ?? 'new'}
            initialGoal={editing ?? undefined}
            linkableAssets={linkableAssets}
            onSubmit={handleSave}
            onCancel={closeDialog}
          />
        ) : null}
      </Dialog>

      <Dialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title="Delete goal?"
        description={deleteTarget ? `Remove “${deleteTarget.name}” from your financial plan?` : ''}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={confirmDelete}>
              Delete goal
            </Button>
          </>
        }
      />
    </div>
  );
}
