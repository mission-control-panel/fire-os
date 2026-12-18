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
import { Button, Card, CardTitle, FieldLabel, Input } from '../ui';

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
  const fi = calculateFIAge({
    currentCorpus: netWorth,
    monthlyAmount: monthlySip,
    targetCorpus: fiTarget,
    cagr: assumptions.expectedReturn,
    currentAge: state.profile.age || 25,
    annualStepUp: assumptions.sipStepUp,
  });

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

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-[28px] leading-tight font-bold tracking-tight">Plan</h1>
        <p className="mt-1 text-sm text-(--color-muted-foreground)">{health.headline}</p>
      </div>
      <Card className="flex flex-col gap-1">
        <CardTitle>Health</CardTitle>
        {health.details.map((detail) => (
          <p key={detail} className="text-sm text-(--color-muted-foreground)">{detail}</p>
        ))}
      </Card>
      <Card className="flex flex-col gap-3">
        <CardTitle>Next Actions</CardTitle>
        {actions.length === 0 ? (
          <p className="text-sm text-(--color-muted-foreground)">No pending actions. You&apos;re up to date.</p>
        ) : actions.map((item) => (
          <label key={item.id} className="flex cursor-pointer items-start gap-3 text-sm">
            <input
              type="checkbox"
              checked={item.completed}
              onChange={(event) => toggleAction(item.id, event.target.checked)}
              className="mt-0.5"
            />
            <span>
              <span className="font-medium">{item.category} · {item.title}</span>
              <span className="block text-(--color-muted-foreground)">{item.description}</span>
            </span>
          </label>
        ))}
      </Card>
      <Card className="flex flex-col gap-3">
        <CardTitle>My tasks</CardTitle>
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
          <Button variant="primary" onClick={addTask} disabled={!taskTitle.trim() || todos.length >= 100}>Add task</Button>
        </div>
        <p className="text-xs text-(--color-muted-foreground)">Tasks with a due date also appear under Reminders below (and in browser notifications when enabled). The Assistant can add, complete, or delete tasks when you ask it.</p>
        {todos.length === 0 ? (
          <p className="text-sm text-(--color-muted-foreground)">No tasks yet.</p>
        ) : todos.map((todo) => (
          <div key={todo.id} className="flex items-center gap-3 text-sm">
            <input type="checkbox" checked={todo.done} aria-label={`Mark "${todo.title}" ${todo.done ? 'not done' : 'done'}`} onChange={(e) => toggleTask(todo.id, e.target.checked)} />
            <span className={todo.done ? 'line-through opacity-60' : ''}>{todo.title}</span>
            {todo.dueDate && <span className="text-(--color-muted-foreground)">{todo.dueDate}</span>}
            {todo.note && <span className="text-(--color-muted-foreground)">{todo.note}</span>}
            <Button size="sm" variant="danger" className="ml-auto" onClick={() => deleteTask(todo.id)}>Delete</Button>
          </div>
        ))}
      </Card>
      <Card className="flex flex-col gap-3">
        <CardTitle>Reminders</CardTitle>
        <div className="flex flex-wrap gap-2">
          {FILTERS.map((f) => (
            <Button key={f.id} size="sm" variant={filter === f.id ? 'primary' : 'secondary'} onClick={() => setFilter(f.id)}>{f.label}</Button>
          ))}
        </div>
        {reminders.length === 0 ? (
          <p className="text-sm text-(--color-muted-foreground)">Nothing due.</p>
        ) : reminders.map((reminder) => (
          <div key={reminder.id} className="flex items-baseline justify-between gap-3 text-sm">
            <span><strong>{reminder.title}</strong> <span className="text-(--color-muted-foreground)">{reminder.dueDate}{reminder.priority === 'overdue' ? ' • overdue' : ''}</span></span>
            <span>{reminder.amount !== undefined ? formatCurrency(reminder.amount, 0) : reminder.priority}</span>
          </div>
        ))}
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="flex flex-col gap-2">
          <CardTitle>FI Projection</CardTitle>
          <p className="text-sm"><span className="text-(--color-muted-foreground)">Target </span><strong className="tabular-nums">{formatCurrency(fiTarget, 0)}</strong></p>
          <p className="text-sm text-(--color-muted-foreground)">
            {fi.unreachable || fi.monthsToFI === null || fi.fiAge === null
              ? 'FI goal not reached within ~83 years at these assumptions — raise your SIP or expected return.'
              : `FI in ${(fi.monthsToFI / 12).toFixed(0)}y (age ${fi.fiAge.toFixed(0)})`}
          </p>
          <p className="text-xs text-(--color-muted-foreground)">
            Estimate: {Math.round(assumptions.expectedReturn * 100)}% return, SIP rising {Math.round(assumptions.sipStepUp * 100)}%/yr, from {formatCurrency(monthlySip, 0)}/mo.
            {!state.profile.fiTarget ? ' Goal is the default ₹5.5Cr — set your own in Profile.' : ''}
          </p>
        </Card>
        {(state.goals ?? []).map((goal) => {
          const plan = planGoal(goal);
          const pct = goal.targetToday > 0 ? Math.min((goal.currentAmount / goal.targetToday) * 100, 100) : 0;
          return (
            <Card key={goal.id} className="flex flex-col gap-2">
              <CardTitle>{goal.name}</CardTitle>
              <p className="text-sm"><span className="text-(--color-muted-foreground)">Target </span><strong className="tabular-nums">{formatCurrency(goal.targetToday, 0)}</strong> · {pct.toFixed(0)}%</p>
              <div role="progressbar" aria-label={`${goal.name} progress`} aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} className="h-2 w-full overflow-hidden rounded-full bg-(--color-muted)">
                <div className="h-full rounded-full bg-(--color-accent)" style={{ width: `${pct}%` }} />
              </div>
              <p className="text-xs text-(--color-muted-foreground)">
                {plan.status === 'missing-data' ? 'Missing planning inputs' : plan.status === 'reached' ? 'Target covered' : `Needs ${formatCurrency(plan.requiredMonthlyContribution ?? 0, 0)}/mo`}
              </p>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
