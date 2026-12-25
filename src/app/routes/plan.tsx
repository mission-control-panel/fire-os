/** Plan route (React port): health, next actions, reminders, FI projection, goals. */
import { useState } from 'react';
import { appState } from '../../lib/appState';
import { formatCurrency } from '../../lib/formatters';
import { persistPortfolioState } from '../../lib/storage';
import { assessHealth } from '../../modules/plan/health-status';
import { generateActionItems } from '../../modules/plan/action-engine';
import { filterReminders, generateReminders, type ReminderKind } from '../../modules/plan/reminders';
import { planGoal } from '../../modules/plan/goal-planning';
import { DEFAULT_FI_TARGET, resolveAssumptions } from '../../types/portfolio';
import { totalNetWorth } from '../../modules/dashboard/kpis';
import { calculateFIAge } from '../../modules/calculators/scenario-modeler';
import { usePortfolioSaved } from '../providers';
import { Alert, Button, Card, CardTitle, EmptyState, FieldLabel, Input, ListItem, ListItemLead, ListItemMeta, ListItemValue, MetricRow, Progress, Select, SelectItem, StatusBadge, cn } from '../ui';
import { AssumptionsNote } from '../components/assumptions-note';

const FILTERS: Array<{ id: string; label: string; kind?: ReminderKind | 'overdue' | 'due-soon' | 'upcoming' }> = [
  { id: 'all', label: 'All' },
  { id: 'overdue', label: 'Overdue', kind: 'overdue' },
  { id: 'due-soon', label: 'Next 30 days', kind: 'due-soon' },
  { id: 'upcoming', label: 'Next 90 days', kind: 'upcoming' },
  { id: 'insurance', label: 'Insurance', kind: 'insurance' },
  { id: 'loan', label: 'Loans', kind: 'loan' },
  { id: 'fd', label: 'FD/RD', kind: 'fd' },
  { id: 'tasks', label: 'My tasks', kind: 'todo' },
];

export function PlanRoute() {
  usePortfolioSaved();
  const state = appState;
  const [filter, setFilter] = useState('all');
  const health = assessHealth(state);
  const actions = generateActionItems(state);
  const reminders = filterReminders(generateReminders(state), (FILTERS.find((f) => f.id === filter)?.kind ?? 'all') as never);
  const assumptions = resolveAssumptions(state.profile);
  const { netWorth } = totalNetWorth(state);
  const fiTarget = state.profile.fiTarget || DEFAULT_FI_TARGET;
  const monthlySip = Object.values(state.sip).reduce((sum, f) => sum + (f.monthlyAmount || 0), 0);

  // Sensitivity: how much later FI lands if the expected return drops 5 points.
  // cagr is clamped so the probe never hits calculateFIAge's negative-rate guard;
  // the main call above already proved the other inputs are valid.
  let sensitivityYears: number | null | undefined;
  if (assumptions.expectedReturn > 0.05) {
    try {
      const probe = calculateFIAge({
        currentCorpus: netWorth,
        monthlyAmount: monthlySip,
        targetCorpus: fiTarget,
        cagr: Math.max(0, assumptions.expectedReturn - 0.05),
        currentAge: state.profile.age || 25,
        annualStepUp: assumptions.sipStepUp,
      });
      sensitivityYears = probe.fiAge === null ? null : Math.round(probe.fiAge);
    } catch {
      sensitivityYears = null;
    }
  }

  const toggleAction = (id: string, completed: boolean) => {
    if (completed) delete state.completedActions[id];
    else state.completedActions[id] = { completedAt: new Date().toISOString() };
    persistPortfolioState(state, { sync: false });
  };

  const [taskTitle, setTaskTitle] = useState('');
  const [taskDueDate, setTaskDueDate] = useState('');
  const [taskNote, setTaskNote] = useState('');
  const todos = [...(state.todos ?? [])].sort((a, b) =>
    Number(a.done) - Number(b.done) || (a.dueDate ?? '9999-12-31').localeCompare(b.dueDate ?? '9999-12-31') || a.createdAt.localeCompare(b.createdAt));

  const addTask = () => {
    const title = taskTitle.trim().slice(0, 200);
    if (!title || (state.todos?.length ?? 0) >= 100) return;
    state.todos = [...(state.todos ?? []), {
      id: `todo-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, title,
      ...(taskDueDate ? { dueDate: taskDueDate } : {}),
      ...(taskNote.trim() ? { note: taskNote.trim().slice(0, 500) } : {}),
      done: false, createdAt: new Date().toISOString(),
    }];
    setTaskTitle(''); setTaskDueDate(''); setTaskNote('');
    persistPortfolioState(state, { sync: false });
  };

  const toggleTask = (id: string, done: boolean) => {
    state.todos = (state.todos ?? []).map((todo) => (todo.id === id ? { ...todo, done } : todo));
    persistPortfolioState(state, { sync: false });
  };

  const deleteTask = (id: string) => {
    state.todos = (state.todos ?? []).filter((todo) => todo.id !== id);
    persistPortfolioState(state, { sync: false });
  };

  const fiProgressPct = fiTarget > 0 ? Math.min(100, Math.round((netWorth / fiTarget) * 100)) : 0;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-[28px] leading-tight font-bold tracking-tight text-(--color-foreground)">Plan</h1>
        <p className="mt-1 text-sm text-(--color-muted-foreground)">{health.headline}</p>
      </div>

      <Alert type="info" title="Plan health" description={health.details.length > 0 ? health.details.join(' • ') : 'All clear — no issues detected.'} />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MetricRow label="Net worth" value={formatCurrency(netWorth, 0)} context="Total assets minus liabilities" />
        <MetricRow label="FI target" value={formatCurrency(fiTarget, 0)} context="Your retirement corpus goal" />
        <MetricRow label="FI progress" value={`${fiProgressPct}%`} context={fiProgressPct >= 100 ? 'Target reached' : fiProgressPct === 0 ? 'No target set' : `${100 - fiProgressPct}% to go`} />
        <MetricRow label="Monthly SIP" value={formatCurrency(monthlySip, 0)} context="Across all funds" />
      </div>

      <Card className="flex flex-col gap-0">
        <CardTitle>Next Actions</CardTitle>
        {actions.length === 0 ? (
          <EmptyState reason="No pending actions." benefit="You&apos;re up to date." />
        ) : actions.map((item) => (
          <ListItem key={item.id} interactive>
            <input
              type="checkbox"
              checked={item.completed}
              onChange={(event) => toggleAction(item.id, event.target.checked)}
              className="mt-0.5 shrink-0"
            />
            <ListItemLead>
              <span className="font-medium text-(--color-foreground)">{item.category} · {item.title}</span>
              <span className="block text-xs text-(--color-muted-foreground)">{item.description}</span>
            </ListItemLead>
          </ListItem>
        ))}
      </Card>

      <Card className="flex flex-col gap-3">
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
          <div>
            <CardTitle>My tasks</CardTitle>
            <p className="text-xs text-(--color-muted-foreground)">
              Tasks with a due date also appear under Reminders. The Assistant can add, complete, or delete tasks.
            </p>
          </div>
          <div className="flex items-end gap-2">
            <Button variant="primary" size="sm" onClick={addTask} disabled={!taskTitle.trim() || todos.length >= 100}>
              Add task
            </Button>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-[1fr_12rem_1fr_auto] sm:items-end">
          <div className="flex flex-col gap-1">
            <FieldLabel htmlFor="task-title">Task</FieldLabel>
            <Input id="task-title" maxLength={200} placeholder="e.g. Renew health insurance" value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') addTask(); }} />
          </div>
          <div className="flex flex-col gap-1">
            <FieldLabel htmlFor="task-due-date">Due date (optional)</FieldLabel>
            <Input id="task-due-date" type="date" value={taskDueDate} onChange={(e) => setTaskDueDate(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1">
            <FieldLabel htmlFor="task-note">Note (optional)</FieldLabel>
            <Input id="task-note" maxLength={500} placeholder="Anything to remember" value={taskNote} onChange={(e) => setTaskNote(e.target.value)} />
          </div>
        </div>
        <p className="text-xs text-(--color-muted-foreground) mt-2">The Assistant can add, complete, or delete tasks when you ask it.</p>
        {todos.length === 0 ? (
          <EmptyState reason="No tasks yet." benefit="Add your first task above." />
        ) : todos.map((todo) => (
          <ListItem key={todo.id} interactive>
            <input type="checkbox" checked={todo.done} aria-label={`Mark "${todo.title}" ${todo.done ? 'not done' : 'done'}`} onChange={(e) => toggleTask(todo.id, e.target.checked)} className="shrink-0" />
            <ListItemLead>
              <span className={cn(todo.done ? 'line-through opacity-60' : '', 'flex-1')}>{todo.title}</span>
              {todo.dueDate && <ListItemMeta>{todo.dueDate}</ListItemMeta>}
              {todo.note && <ListItemMeta>{todo.note}</ListItemMeta>}
            </ListItemLead>
            <ListItemValue>
              <Button size="sm" variant="danger" className="shrink-0" onClick={() => deleteTask(todo.id)}>Delete</Button>
            </ListItemValue>
          </ListItem>
        ))}
      </Card>

      <Card className="flex flex-col gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <CardTitle>Reminders</CardTitle>
          <div className="flex items-center gap-2">
            <Select value={filter} onValueChange={setFilter} aria-label="Filter reminders">
              <SelectItem key="all" value="all">All</SelectItem>
              <SelectItem key="overdue" value="overdue">Overdue</SelectItem>
              <SelectItem key="due-soon" value="due-soon">Next 30 days</SelectItem>
              <SelectItem key="upcoming" value="upcoming">Next 90 days</SelectItem>
              <SelectItem key="insurance" value="insurance">Insurance</SelectItem>
              <SelectItem key="loan" value="loan">Loans</SelectItem>
              <SelectItem key="fd" value="fd">FD/RD</SelectItem>
            </Select>
            <Button size="sm" variant={filter === 'tasks' ? 'primary' : 'secondary'} onClick={() => setFilter('tasks')}>
              My tasks
            </Button>
          </div>
        </div>
        {reminders.length === 0 ? (
          <EmptyState reason="Nothing due." benefit="Reminders appear here when a task or goal has a due date." />
        ) : reminders.map((reminder) => (
          <ListItem key={reminder.id}>
            <ListItemLead>
              <span className="font-medium text-(--color-foreground)">{reminder.title}</span>
              <ListItemMeta>
                {reminder.dueDate}{reminder.priority === 'overdue' ? ' • overdue' : ''}
              </ListItemMeta>
            </ListItemLead>
            <ListItemValue>
              <div className="flex items-baseline gap-1.5">
                <StatusBadge variant={reminder.priority === 'overdue' ? 'danger' : 'neutral'}>
                  {reminder.priority === 'overdue' ? 'Overdue' : reminder.priority}
                </StatusBadge>
                <span className="text-(--color-foreground) tabular-nums">
                  {reminder.amount !== undefined ? formatCurrency(reminder.amount, 0) : ''}
                </span>
              </div>
            </ListItemValue>
          </ListItem>
        ))}
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="flex flex-col gap-2">
          <CardTitle>FI Projection</CardTitle>
          <p className="text-sm"><span className="text-(--color-muted-foreground)">Target </span><strong className="tabular-nums">{formatCurrency(fiTarget, 0)}</strong></p>
          <Progress value={fiProgressPct} label="Progress to FI" detail={
            fiProgressPct >= 100
              ? 'Target reached'
              : fiProgressPct === 0
                ? 'No FI target set — set one in Profile to project.'
                : `${100 - fiProgressPct}% to go`
          } />
          <p className="text-xs text-(--color-muted-foreground)">
            Estimate: {Math.round(assumptions.expectedReturn * 100)}% return, SIP rising {Math.round(assumptions.sipStepUp * 100)}%/yr, from {formatCurrency(monthlySip, 0)}/mo.
          </p>
          <AssumptionsNote profile={state.profile} showGoalDefault={state.profile.fiTarget === null} sensitivityYears={sensitivityYears} />
        </Card>
        {(state.goals ?? []).map((goal) => {
          const plan = planGoal(goal);
          const pct = goal.targetToday > 0 ? Math.min((goal.currentAmount / goal.targetToday) * 100, 100) : 0;
          return (
            <Card key={goal.id} className="flex flex-col gap-2">
              <CardTitle>{goal.name}</CardTitle>
              <p className="text-sm"><span className="text-(--color-muted-foreground)">Target </span><strong className="tabular-nums">{formatCurrency(goal.targetToday, 0)}</strong> · {pct.toFixed(0)}%</p>
              <Progress value={pct} label="Progress" detail={
                plan.status === 'missing-data' ? 'Missing planning inputs' : plan.status === 'reached' ? 'Target covered' : `Needs ${formatCurrency(plan.requiredMonthlyContribution ?? 0, 0)}/mo`
              } />
            </Card>
          );
        })}
      </div>
    </div>
  );
}
