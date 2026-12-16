import { describe, expect, it } from 'vitest';
import { initializeState } from '../../types/state';
import { generateReminders, filterReminders } from './reminders';

describe('reminders', () => {
  it('derives FD, insurance, loan and goal reminders with priorities', () => {
    const state = initializeState();
    state.fd = { fd1: { amount: 100000, currency: 'INR', maturityDate: '2026-01-20' } };
    state.insurance.termLife.expiryDate = '2026-02-15';
    state.liabilities = { liability1: { name: 'Home', amount: 500000, emiAmount: 10000, dueDay: 5 } };
    state.goals = [{ id: 'g1', name: 'Home', kind: 'home', targetToday: 1000000, targetDate: '2026-02', inflation: 'cpi', linkedAssetIds: [], currentAmount: 0, priority: 1, riskBucket: 'medium' }];
    const now = new Date('2026-01-10T00:00:00');
    const reminders = generateReminders(state, now);
    expect(reminders.some((r) => r.kind === 'fd' && r.priority === 'due-soon')).toBe(true);
    expect(reminders.some((r) => r.kind === 'insurance')).toBe(true);
    expect(reminders.some((r) => r.kind === 'loan')).toBe(true);
    expect(reminders.some((r) => r.kind === 'goal')).toBe(true);
    expect(filterReminders(reminders, 'overdue').every((r) => r.priority === 'overdue')).toBe(true);
  });

  it('surfaces open due-date tasks as todo reminders, skipping done and undated ones', () => {
    const state = initializeState();
    state.todos = [
      { id: 't1', title: 'Renew insurance', dueDate: '2026-01-05', done: false, createdAt: '2026-01-01T00:00:00Z' },
      { id: 't2', title: 'Done thing', dueDate: '2026-01-02', done: true, createdAt: '2026-01-01T00:00:00Z' },
      { id: 't3', title: 'Someday', done: false, createdAt: '2026-01-01T00:00:00Z' },
    ];
    const reminders = generateReminders(state, new Date('2026-01-10T00:00:00'));
    expect(reminders).toEqual([
      expect.objectContaining({ id: 'todo-t1', kind: 'todo', priority: 'overdue', title: 'Renew insurance' }),
    ]);
  });

  it('returns empty for a fresh state', () => {
    expect(generateReminders(initializeState(), new Date('2026-01-10T00:00:00'))).toEqual([]);
  });
});
