/** Plan route: health, next actions, reminders, FI projection, goals. */
import { useMemo, useState } from 'react';
import { appState } from '../../lib/appState';
import { formatCurrency } from '../../lib/formatters';
import { persistPortfolioState } from '../../lib/storage';
import { assessHealth } from '../../modules/plan/health-status';
import { generateActionItems } from '../../modules/plan/action-engine';
import { filterReminders, generateReminders, type ReminderKind, type ReminderPriority } from '../../modules/plan/reminders';

type ReminderFilter = 'all' | ReminderPriority | ReminderKind;
import { planGoal } from '../../modules/plan/goal-planning';
import { calculateFIAge } from '../../modules/calculators/scenario-modeler';
import { DEFAULT_FI_TARGET, resolveAssumptions } from '../../types/portfolio';
import { totalNetWorth } from '../../modules/dashboard/kpis';
import { usePortfolioSaved } from '../providers';
import {
  Alert,
  Button,
  Card,
  CardTitle,
  EmptyState,
  FieldLabel,
  Input,
  ListItem,
  ListItemLead,
  ListItemMeta,
  ListItemValue,
  MetricRow,
  Progress,
  Select,
  SelectItem,
  StatusBadge,
  cn,
} from '../ui';

const FILTER_OPTIONS: Array<{ value: ReminderFilter; label: string }> = [
  { value: 'all', label: 'All reminders' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'due-soon', label: 'Next 30 days' },
  { value: 'upcoming', label: 'Next 90 days' },
  { value: 'insurance', label: 'Insurance' },
  { value: 'loan', label: 'Loans' },
  { value: 'fd', label: 'FD / RD' },
  { value: 'todo', label: 'My tasks' },
];

export function PlanRoute() {
  usePortfolioSaved();
  const state = appState;
  const [filter, setFilter] = useState<ReminderFilter>('all');
  const [taskError, setTaskError] = useState<string | null>(null);
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDueDate, setTaskDueDate] = useState('');
  const [taskNote, setTaskNote] = useState('');

  const health = assessHealth(state);
  const actions = generateActionItems(state);
  const reminders = filterReminders(generateReminders(state), filter);
  const assumptions = resolveAssumptions(state.profile);
  const { netWorth } = totalNetWorth(state);
  const fiTarget = state.profile.fiTarget || DEFAULT_FI_TARGET;
  const monthlySip = Object.values(state.sip).reduce((sum, f) => sum + (f.monthlyAmount || 0), 0);
  const age = Number.isFinite(state.profile.age) && state.profile.age > 0 ? state.profile.age : 30;

  const fiEta = useMemo(() => {
    if (fiTarget <= 0 || netWorth < 0 || assumptions.expectedReturn < 0) return null;
    try {
      return calculateFIAge({
        currentCorpus: netWorth,
        monthlyAmount: Math.max(0, monthlySip),
        targetCorpus: fiTarget,
        cagr: assumptions.expectedReturn,
        currentAge: age,
        annualStepUp: assumptions.sipStepUp,
      });
    } catch {
      return null;
    }
  }, [netWorth, monthlySip, fiTarget, assumptions.expectedReturn, assumptions.sipStepUp, age]);

  const toggleAction = (id: string, completed: boolean) => {
    if (completed) delete state.completedActions[id];
    else state.completedActions[id] = { completedAt: new Date().toISOString() };
    persistPortfolioState(state);
  };

  const todos = [...(state.todos ?? [])].sort(
    (a, b) =>
      Number(a.done) - Number(b.done) ||
      (a.dueDate ?? '9999-12-31').localeCompare(b.dueDate ?? '9999-12-31') ||
      a.createdAt.localeCompare(b.createdAt),
  );

  const addTask = () => {
    const title = taskTitle.trim().slice(0, 200);
    if (!title) {
      setTaskError('Enter a task title before adding.');
      return;
    }
    if ((state.todos?.length ?? 0) >= 100) {
      setTaskError('Task limit (100) reached. Delete or finish older tasks first.');
      return;
    }
    state.todos = [
      ...(state.todos ?? []),
      {
        id: `todo-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        title,
        ...(taskDueDate ? { dueDate: taskDueDate } : {}),
        ...(taskNote.trim() ? { note: taskNote.trim().slice(0, 500) } : {}),
        done: false,
        createdAt: new Date().toISOString(),
      },
    ];
    setTaskError(null);
    setTaskTitle('');
    setTaskDueDate('');
    setTaskNote('');
    persistPortfolioState(state);
  };

  const toggleTask = (id: string, done: boolean) => {
    state.todos = (state.todos ?? []).map((todo) => (todo.id === id ? { ...todo, done } : todo));
    persistPortfolioState(state);
  };

  const deleteTask = (id: string) => {
    state.todos = (state.todos ?? []).filter((todo) => todo.id !== id);
    persistPortfolioState(state);
  };

  const fiProgressPct = fiTarget > 0 ? Math.min(100, Math.round((netWorth / fiTarget) * 100)) : 0;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="font-(--font-display) text-[28px] leading-tight font-bold tracking-tight text-(--color-foreground)">
          Plan
        </h1>
        <p className="mt-1 text-sm text-(--color-muted-foreground)">{health.headline}</p>
      </div>

      <Alert
        type="info"
        title="Plan health"
        description={health.details.length > 0 ? health.details.join(' · ') : 'All clear — no issues detected.'}
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MetricRow label="Net worth" value={formatCurrency(netWorth, 0)} context="Assets minus liabilities" />
        <MetricRow label="FI target" value={formatCurrency(fiTarget, 0)} context="Retirement corpus goal" />
        <MetricRow
          label="FI progress"
          value={`${fiProgressPct}%`}
          context={
            fiProgressPct >= 100
              ? 'Target reached'
              : fiEta && !fiEta.unreachable && fiEta.monthsToFI !== null
                ? `~${(fiEta.monthsToFI / 12).toFixed(1)} yrs left (age ${fiEta.fiAge?.toFixed(1)})`
                : `${100 - fiProgressPct}% to go`
          }
        />
        <MetricRow label="Monthly SIP" value={formatCurrency(monthlySip, 0)} context="Across all funds" />
      </div>

      <Card className="flex flex-col gap-0">
        <CardTitle>Next Actions</CardTitle>
        {actions.length === 0 ? (
          <EmptyState reason="No pending actions." benefit="You’re up to date." />
        ) : (
          actions.map((item) => (
            <ListItem key={item.id} interactive>
              <input
                type="checkbox"
                checked={item.completed}
                onChange={(event) => toggleAction(item.id, event.target.checked)}
                className="mt-0.5 shrink-0"
              />
              <ListItemLead>
                <span className="font-medium text-(--color-foreground)">
                  {item.category} · {item.title}
                </span>
                <span className="block text-xs text-(--color-muted-foreground)">{item.description}</span>
              </ListItemLead>
            </ListItem>
          ))
        )}
      </Card>

      <Card className="flex flex-col gap-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <CardTitle>My tasks</CardTitle>
            <p className="text-xs text-(--color-muted-foreground)">
              Tasks with a due date appear in Reminders. The Assistant can add, complete, or delete tasks with your confirmation.
            </p>
          </div>
          <Button variant="primary" size="sm" onClick={addTask} disabled={todos.length >= 100}>
            Add task
          </Button>
        </div>
        <div className="grid gap-3 sm:grid-cols-[1fr_12rem_1fr] sm:items-end">
          <div className="flex flex-col gap-1">
            <FieldLabel htmlFor="task-title">Task</FieldLabel>
            <Input
              id="task-title"
              maxLength={200}
              placeholder="e.g. Renew health insurance"
              value={taskTitle}
              error={taskError ?? undefined}
              onChange={(e) => {
                setTaskTitle(e.target.value);
                if (taskError) setTaskError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') addTask();
              }}
            />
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
        {todos.length === 0 ? (
          <EmptyState reason="No tasks yet." benefit="Add your first task above." />
        ) : (
          todos.map((todo) => (
            <ListItem key={todo.id} interactive>
              <input
                type="checkbox"
                checked={todo.done}
                aria-label={`Mark "${todo.title}" ${todo.done ? 'not done' : 'done'}`}
                onChange={(e) => toggleTask(todo.id, e.target.checked)}
                className="shrink-0"
              />
              <ListItemLead>
                <span className={cn(todo.done ? 'line-through opacity-60' : '', 'flex-1')}>{todo.title}</span>
                {todo.dueDate && <ListItemMeta>{todo.dueDate}</ListItemMeta>}
                {todo.note && <ListItemMeta>{todo.note}</ListItemMeta>}
              </ListItemLead>
              <ListItemValue>
                <Button size="sm" variant="danger" className="shrink-0" onClick={() => deleteTask(todo.id)}>
                  Delete
                </Button>
              </ListItemValue>
            </ListItem>
          ))
        )}
      </Card>

      <Card className="flex flex-col gap-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <CardTitle>Reminders</CardTitle>
          <div className="w-48">
            <Select value={filter} onValueChange={(v) => setFilter(v as ReminderFilter)} aria-label="Filter reminders">
              {FILTER_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </Select>
          </div>
        </div>
        {reminders.length === 0 ? (
          <EmptyState reason="Nothing due." benefit="Reminders appear here when a task or goal has a due date." />
        ) : (
          reminders.map((reminder) => (
            <ListItem key={reminder.id}>
              <ListItemLead>
                <span className="font-medium text-(--color-foreground)">{reminder.title}</span>
                <ListItemMeta>
                  {reminder.dueDate}
                  {reminder.priority === 'overdue' ? ' · overdue' : ''}
                </ListItemMeta>
              </ListItemLead>
              <ListItemValue>
                <div className="flex items-baseline gap-1.5">
                  <StatusBadge variant={reminder.priority === 'overdue' ? 'danger' : 'neutral'}>
                    {reminder.priority === 'overdue' ? 'Overdue' : reminder.priority}
                  </StatusBadge>
                  <span className="font-mono text-(--color-foreground) tabular-nums">
                    {reminder.amount !== undefined ? formatCurrency(reminder.amount, 0) : ''}
                  </span>
                </div>
              </ListItemValue>
            </ListItem>
          ))
        )}
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="flex flex-col gap-2">
          <CardTitle>FI Projection</CardTitle>
          <p className="text-sm">
            <span className="text-(--color-muted-foreground)">Target </span>
            <strong className="font-mono tabular-nums">{formatCurrency(fiTarget, 0)}</strong>
          </p>
          <Progress
            value={fiProgressPct}
            label="Progress to FI"
            detail={
              fiProgressPct >= 100
                ? 'Target reached'
                : fiEta && !fiEta.unreachable && fiEta.fiAge !== null
                  ? `Projected FI at age ${fiEta.fiAge.toFixed(1)} (${((fiEta.monthsToFI ?? 0) / 12).toFixed(1)} yrs)`
                  : `${100 - fiProgressPct}% to go`
            }
          />
          <p className="text-xs text-(--color-muted-foreground)">
            Estimate: {Math.round(assumptions.expectedReturn * 100)}% return, SIP rising {Math.round(assumptions.sipStepUp * 100)}%/yr, from{' '}
            {formatCurrency(monthlySip, 0)}/mo.
            {!state.profile.fiTarget ? ' Goal uses the default ₹5.5Cr — set your own in Profile.' : ''}
          </p>
        </Card>
        {(state.goals ?? []).map((goal) => {
          const plan = planGoal(goal);
          const pct = goal.targetToday > 0 ? Math.min((goal.currentAmount / goal.targetToday) * 100, 100) : 0;
          return (
            <Card key={goal.id} className="flex flex-col gap-2">
              <CardTitle>{goal.name}</CardTitle>
              <p className="text-sm">
                <span className="text-(--color-muted-foreground)">Target </span>
                <strong className="font-mono tabular-nums">{formatCurrency(goal.targetToday, 0)}</strong> · {pct.toFixed(0)}%
              </p>
              <Progress
                value={pct}
                label="Progress"
                detail={
                  plan.status === 'missing-data'
                    ? 'Missing planning inputs'
                    : plan.status === 'reached'
                      ? 'Target covered'
                      : `Needs ${formatCurrency(plan.requiredMonthlyContribution ?? 0, 0)}/mo`
                }
              />
            </Card>
          );
        })}
      </div>
    </div>
  );
}
