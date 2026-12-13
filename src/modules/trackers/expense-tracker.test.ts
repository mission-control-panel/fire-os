import { describe, expect, it } from 'vitest';
import { budgetVsActual, calculateExpenseRate, expenseByCategory } from './expense-tracker';

describe('expense-tracker', () => {
  const expenses = [
    { date: '2026-01-05', category: 'Food', amount: 1000, linkedToSWP: false },
    { date: '2026-01-20', category: 'Food', amount: 3000, linkedToSWP: false },
    { date: '2026-02-05', category: 'Rent', amount: 20000, linkedToSWP: false },
  ];

  it('averages per calendar month, not per entry', () => {
    const rate = calculateExpenseRate(expenses, '');
    expect(rate.totalMonths).toBe(2);
    expect(rate.monthlyAverage).toBe(12000);
  });

  it('groups by category and compares budget', () => {
    expect(expenseByCategory(expenses)[0]).toEqual({ category: 'Rent', total: 20000, count: 1 });
    const rows = budgetVsActual(expenses, { Food: 3000 }, '2026-01');
    expect(rows.find((r) => r.category === 'Food')).toEqual({ category: 'Food', planned: 3000, actual: 4000, variance: -1000, overBudget: true });
  });
});
