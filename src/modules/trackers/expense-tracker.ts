export interface Expense {
  date: string; // YYYY-MM-DD
  category: string;
  amount: number;
  linkedToSWP: boolean;
  idempotencyKey?: string;
}

interface ExpenseRate {
  monthlyAverage: number;
  totalMonths: number;
}

export function addExpense(expenses: Expense[], newExpense: Expense): Expense[] {
  return [...expenses, newExpense];
}

export const DEFAULT_EXPENSE_CATEGORIES = ['SWP', 'Rent', 'Food', 'Travel', 'Utilities', 'Other'] as const;

/** Distinct calendar months (`YYYY-MM`) present in the expense list. */
export function expenseMonths(expenses: Expense[]): string[] {
  const months = new Set<string>();
  for (const e of expenses) {
    if (/^\d{4}-\d{2}/.test(e.date) && Number.isFinite(e.amount)) months.add(e.date.slice(0, 7));
  }
  return [...months].sort();
}

/** Average of the user's own recorded expenses; no hardcoded target. */
export function calculateExpenseRate(
  expenses: Expense[],
  _startDate: string
): ExpenseRate {
  const valid = expenses.filter((e) => Number.isFinite(e.amount) && /^\d{4}-\d{2}/.test(e.date));
  if (valid.length === 0) {
    return {
      monthlyAverage: 0,
      totalMonths: 0,
    };
  }

  const totalAmount = valid.reduce((sum, e) => sum + e.amount, 0);
  const months = expenseMonths(valid).length || 1;
  const monthlyAverage = Math.round(totalAmount / months);

  return {
    monthlyAverage,
    totalMonths: months,
  };
}

export interface CategoryTotal {
  category: string;
  total: number;
  count: number;
}

export function expenseByCategory(expenses: Expense[]): CategoryTotal[] {
  const map = new Map<string, CategoryTotal>();
  for (const e of expenses) {
    if (!Number.isFinite(e.amount)) continue;
    const row = map.get(e.category) ?? { category: e.category, total: 0, count: 0 };
    row.total += e.amount;
    row.count += 1;
    map.set(e.category, row);
  }
  return [...map.values()].sort((a, b) => b.total - a.total || a.category.localeCompare(b.category));
}

export interface BudgetRow {
  category: string;
  planned: number;
  actual: number;
  variance: number;
  overBudget: boolean;
}

/** Planned-vs-actual for the current month; categories without a budget still show actuals. */
export function budgetVsActual(
  expenses: Expense[],
  budgets: Record<string, number>,
  month: string,
): BudgetRow[] {
  const inMonth = expenses.filter((e) => e.date.startsWith(month) && Number.isFinite(e.amount));
  const actualByCat = new Map<string, number>();
  for (const e of inMonth) actualByCat.set(e.category, (actualByCat.get(e.category) ?? 0) + e.amount);
  const categories = new Set([...Object.keys(budgets), ...actualByCat.keys()]);
  return [...categories].sort().map((category) => {
    const planned = budgets[category] ?? 0;
    const actual = actualByCat.get(category) ?? 0;
    return { category, planned, actual, variance: planned - actual, overBudget: planned > 0 && actual > planned };
  });
}

export function renderExpenseTracker(state: any): string {
  const expenses = state.expenses || [];
  const rate = calculateExpenseRate(
    expenses,
    state.swpSchedule?.startDate || new Date().toISOString().split("T")[0]
  );

  const contentHtml = expenses.length === 0
    ? "<p style='margin-bottom: 1.5rem; color: var(--text-secondary);'>No expenses tracked yet.</p>"
    : `
      <p>Monthly Average: ₹${Math.round(rate.monthlyAverage / 1000)}K</p>
      <p>Total SWP withdrawals: ${rate.totalMonths} months</p>
    `;

  return `
    <div class="expense-tracker">
      <h3>SWP Expense Tracking</h3>
      ${contentHtml}
      <button id="add-expense-btn" class="btn btn-primary">+ Add Expense</button>
    </div>
  `;
}
