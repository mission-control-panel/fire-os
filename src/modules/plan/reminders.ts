/** Derived reminders hub: pure aggregation over existing state dates. No new persisted section. */
import type { FireOSState } from '../../types/state';
import { checkWatchdogRules } from '../watchdog/fund-manager-alerts';
import { nextEmiDate } from '../loans/loan-engine';
import { localISODate } from '../../lib/formatters';

export type ReminderKind = 'fd' | 'rd' | 'insurance' | 'loan' | 'tax' | 'swp' | 'goal' | 'watchdog' | 'gov' | 'gold' | 'todo';
export type ReminderPriority = 'overdue' | 'due-soon' | 'upcoming';

export interface Reminder {
  id: string;
  kind: ReminderKind;
  title: string;
  dueDate: string;
  amount?: number;
  detail: string;
  priority: ReminderPriority;
}

const DAY_MS = 86_400_000;

function priorityFor(dueDate: string, now: Date): ReminderPriority | null {
  const t = Date.parse(dueDate);
  if (!Number.isFinite(t)) return null;
  const days = Math.ceil((t - now.getTime()) / DAY_MS);
  if (days < 0) return 'overdue';
  if (days <= 30) return 'due-soon';
  if (days <= 90) return 'upcoming';
  return null;
}

export function generateReminders(state: FireOSState, now = new Date()): Reminder[] {
  const out: Reminder[] = [];
  const push = (r: Omit<Reminder, 'priority'>) => {
    const priority = priorityFor(r.dueDate, now);
    if (priority) out.push({ ...r, priority });
  };

  for (const [key, holding] of Object.entries(state.fd ?? {})) {
    if (holding.maturityDate) push({ id: `fd-${key}`, kind: 'fd', title: `FD matures: ${holding.bank || key}`, dueDate: holding.maturityDate, amount: holding.amount, detail: 'Fixed deposit maturity' });
  }
  for (const [key, rd] of Object.entries(state.rd ?? {})) {
    push({ id: `rd-${key}`, kind: 'rd', title: `RD matures: ${rd.bank || key}`, dueDate: rd.maturityDate, amount: rd.monthlyAmount, detail: 'Recurring deposit maturity' });
  }
  for (const scheme of state.govSchemes ?? []) {
    if (scheme.maturityDate) push({ id: `gov-${scheme.scheme}-${scheme.maturityDate}`, kind: 'gov', title: `${scheme.scheme} matures`, dueDate: scheme.maturityDate, amount: scheme.balance, detail: 'Post-office scheme maturity' });
  }
  for (const sgb of state.gold?.sgb ?? []) {
    push({ id: `sgb-${sgb.tranche}`, kind: 'gold', title: `SGB matures: ${sgb.tranche}`, dueDate: sgb.maturityDate, amount: sgb.grams * sgb.purchasePricePerGram, detail: 'Sovereign Gold Bond maturity' });
  }
  const termExpiry = state.insurance?.termLife?.expiryDate;
  if (termExpiry) push({ id: 'ins-term', kind: 'insurance', title: 'Term insurance expiry', dueDate: termExpiry, amount: state.insurance.termLife.annualPremium, detail: state.insurance.termLife.provider || 'Term life' });
  const healthExpiry = state.insurance?.health?.expiryDate;
  if (healthExpiry) push({ id: 'ins-health', kind: 'insurance', title: 'Health insurance expiry', dueDate: healthExpiry, amount: state.insurance.health.annualPremium, detail: state.insurance.health.provider || 'Health' });
  for (const policy of state.insurance?.policies ?? []) {
    if (policy.expiryDate) push({ id: `ins-${policy.id}`, kind: 'insurance', title: `Policy expiry: ${policy.provider || policy.kind}`, dueDate: policy.expiryDate, amount: policy.annualPremium, detail: `${policy.kind} policy` });
  }
  for (const [key, liability] of Object.entries(state.liabilities ?? {})) {
    const due = nextEmiDate(liability, now);
    if (due && liability.emiAmount) push({ id: `loan-${key}`, kind: 'loan', title: `EMI due: ${liability.name || key}`, dueDate: due, amount: liability.emiAmount, detail: 'Loan EMI' });
  }
  if (state.taxCalendar?.harvestTarget && state.taxCalendar.harvestTarget > 0) {
    const yearEnd = `${now.getFullYear()}-03-31`;
    push({ id: 'tax-harvest', kind: 'tax', title: 'LTCG harvest window closes (FY end)', dueDate: yearEnd, amount: state.taxCalendar.harvestTarget, detail: `Harvest target ${state.taxCalendar.harvestTarget}` });
  }
  if (state.swpSchedule?.enabled && state.swpSchedule.startDate) {
    const start = state.swpSchedule.startDate.slice(0, 7);
    const current = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    if (current >= start) {
      const due = `${current}-${String(Math.min(28, now.getDate())).padStart(2, '0')}`;
      push({ id: 'swp-monthly', kind: 'swp', title: 'SWP monthly withdrawal', dueDate: due, amount: state.swpSchedule.monthlyAmount, detail: 'Scheduled SWP' });
    }
  }
  for (const todo of state.todos ?? []) {
    if (!todo.done && todo.dueDate) push({ id: `todo-${todo.id}`, kind: 'todo', title: todo.title, dueDate: todo.dueDate, detail: todo.note || 'Task' });
  }
  for (const goal of state.goals ?? []) {
    if (goal.targetDate) push({ id: `goal-${goal.id}`, kind: 'goal', title: `Goal target: ${goal.name}`, dueDate: `${goal.targetDate}-01`, amount: goal.targetToday, detail: goal.kind });
  }
  for (const alert of checkWatchdogRules(state.watchdogRules ?? [])) {
    out.push({ id: `watchdog-${alert.fund}-${alert.type}`, kind: 'watchdog', title: alert.message, dueDate: localISODate(now), detail: alert.action, priority: alert.severity === 'critical' || alert.severity === 'high' ? 'overdue' : 'due-soon' });
  }

  const rank: Record<ReminderPriority, number> = { overdue: 0, 'due-soon': 1, upcoming: 2 };
  return out.sort((a, b) => rank[a.priority] - rank[b.priority] || a.dueDate.localeCompare(b.dueDate) || a.title.localeCompare(b.title));
}

export function filterReminders(reminders: Reminder[], filter: 'all' | ReminderPriority | ReminderKind): Reminder[] {
  if (filter === 'all') return reminders;
  return reminders.filter((r) => r.priority === filter || r.kind === filter);
}
