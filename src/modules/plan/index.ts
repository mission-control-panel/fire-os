import { createFeatureContext, type FeatureContext } from '../../core/feature-context';
import { renderHealthStatusBanner, attachHealthBannerListeners } from './health-status';
import { renderActionItems } from './action-engine';
import { renderNetWorthHistory } from './net-worth-history';
import { renderMilestones } from './milestones';
import { renderPlainEnglishSummary } from './plain-english';
import { renderCashflowSummary } from './cashflow-summary';
import { filterReminders, generateReminders, type ReminderKind, type ReminderPriority } from './reminders';
import { formatCurrency } from '../../lib/formatters';
import './styles.css';

let containerId = 'plan';
let activeContext = createFeatureContext();
let D = activeContext.state;

import { DEFAULT_FI_TARGET, resolveAssumptions } from '../../types/portfolio';

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    switch (character) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

export function initPlanModule(id: string = 'plan', context: FeatureContext = activeContext) {
  containerId = id;
  activeContext = context;
  D = context.state;
}

export function renderPlan(context: FeatureContext = activeContext) {
  activeContext = context;
  D = context.state;
  const el = document.getElementById(containerId);
  if (!el) return;

  const { netWorth } = context.ports.calculations.totalNetWorth(D);
  const fiTarget = D.profile?.fiTarget || DEFAULT_FI_TARGET;
  const currentAge = D.profile?.age || 25;
  const totalMonthlyAmount = Object.values(D.sip || {}).reduce(
    (sum, f) => sum + (f.monthlyAmount || 0),
    0,
  );
  const fiProgressPct = fiTarget > 0 ? Math.min((netWorth / fiTarget) * 100, 100) : 0;
  const goalIsDefault = !D.profile?.fiTarget;
  const assumptions = resolveAssumptions(D.profile);
  const baseScenario = context.ports.calculations.calculateFIAge({
    currentCorpus: netWorth,
    monthlyAmount: totalMonthlyAmount,
    targetCorpus: fiTarget,
    cagr: assumptions.expectedReturn,
    currentAge,
    annualStepUp: assumptions.sipStepUp,
  });

  const goalCards = (D.goals ?? [])
    .map((goal) => {
      const pct = goal.targetToday > 0 ? Math.min((goal.currentAmount / goal.targetToday) * 100, 100) : 0;
      return `
          <section class="plan-card">
            <h2 class="plan-card-title">${escapeHtml(goal.name)}</h2>
            <div class="plan-kpi-row">
              <div class="plan-kpi">
                <span class="plan-kpi-label">Target</span>
                <span class="plan-kpi-value">${formatCurrency(goal.targetToday, 0)}</span>
              </div>
              <div class="plan-kpi">
                <span class="plan-kpi-label">Progress</span>
                <span class="plan-kpi-value">${pct.toFixed(0)}%</span>
              </div>
            </div>
            <div class="plan-progress-bar">
              <div class="plan-progress-fill" style="width:${pct.toFixed(0)}%"></div>
            </div>
          </section>
        `;
    })
    .join('');

  const fiProjectionNote =
    baseScenario.unreachable || baseScenario.monthsToFI === null || baseScenario.fiAge === null
      ? 'FI goal not reached within ~83 years at these assumptions — raise your SIP or expected return.'
      : `FI in <strong>${(baseScenario.monthsToFI / 12).toFixed(0)}y</strong> (age ${baseScenario.fiAge.toFixed(0)})`;

  el.innerHTML = `
    <div class="plan-container">
      ${renderHealthStatusBanner(D)}
      
      <div class="plan-grid">
        <div class="plan-col">
          ${renderPlainEnglishSummary(D)}
          
          <section class="plan-card">
            ${renderCashflowSummary(D)}
          </section>
          
          <section class="plan-card">
            <h2 class="plan-card-title">Next Actions</h2>
            <div class="plan-actions-container">
              ${renderActionItems(D)}
            </div>
          </section>

          <section class="plan-card">
            <h2 class="plan-card-title">Reminders</h2>
            <div class="plan-actions-container">
              <div style="display:flex;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.75rem;">
                <button type="button" class="btn-secondary reminder-filter-btn" data-reminder-filter="all">All</button>
                <button type="button" class="btn-secondary reminder-filter-btn" data-reminder-filter="overdue">Overdue</button>
                <button type="button" class="btn-secondary reminder-filter-btn" data-reminder-filter="due-soon">Next 30 days</button>
                <button type="button" class="btn-secondary reminder-filter-btn" data-reminder-filter="upcoming">Next 90 days</button>
                <button type="button" class="btn-secondary reminder-filter-btn" data-reminder-filter="insurance">Insurance</button>
                <button type="button" class="btn-secondary reminder-filter-btn" data-reminder-filter="loan">Loans</button>
                <button type="button" class="btn-secondary reminder-filter-btn" data-reminder-filter="fd">FD/RD</button>
              </div>
              <div id="reminders-list">${renderRemindersList('all')}</div>
            </div>
          </section>
        </div>
        
        <div class="plan-col">
          <section class="plan-card">
            ${renderNetWorthHistory(D)}
          </section>
          
          <section class="plan-card">
            ${renderMilestones(D)}
          </section>
          
          <section class="plan-card plan-fi-card">
            <h2 class="plan-card-title">FI Projection</h2>
            <div class="plan-kpi-row">
              <div class="plan-kpi">
                <span class="plan-kpi-label">Target</span>
                <span class="plan-kpi-value">${formatCurrency(fiTarget, 0)}</span>
              </div>
              <div class="plan-kpi">
                <span class="plan-kpi-label">Progress</span>
                <span class="plan-kpi-value plan-kpi-value--accent">${fiProgressPct.toFixed(0)}%</span>
              </div>
            </div>
            <div class="plan-progress-bar">
              <div class="plan-progress-fill" style="width:${fiProgressPct.toFixed(0)}%"></div>
            </div>
            <p class="plan-progress-note">${fiProjectionNote}</p>
            <p class="plan-assumptions">Estimate: assumes ${Math.round(assumptions.expectedReturn * 100)}% a year return and your SIP rising ${Math.round(assumptions.sipStepUp * 100)}% each year, from ${formatCurrency(totalMonthlyAmount, 0)}/mo. Actual returns will differ.</p>
            ${goalIsDefault ? `<p class="plan-assumptions plan-assumptions--hint">Goal is the default ${formatCurrency(fiTarget, 0)} — set your own in Profile.</p>` : ''}
          </section>
          
          ${goalCards}
        </div>
      </div>
    </div>
  `;

  // Attach event listeners for dynamic components
  attachHealthBannerListeners();
  el.querySelectorAll<HTMLButtonElement>('.reminder-filter-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const list = el.querySelector('#reminders-list');
      if (list) list.innerHTML = renderRemindersList(btn.dataset.reminderFilter ?? 'all');
    });
  });
  
  // Attach listeners for action checkboxes to update state
  const checkboxes = el.querySelectorAll('.action-checkbox');
  checkboxes.forEach(cb => {
    cb.addEventListener('change', (e) => {
      const target = e.target as HTMLInputElement;
      const id = target.getAttribute('data-action-id');
      if (id) {
        if (target.checked) {
          D.completedActions[id] = { completedAt: new Date().toISOString() };
        } else {
          delete D.completedActions[id];
        }
        // Save state and re-render
        // Assuming we have a saveState or we dispatch an event. For now re-render Plan
        // to reflect state changes UI
        renderPlan();
      }
    });
  });
}

function renderRemindersList(filter: string): string {
  const all = generateReminders(D);
  const kindFilters: ReminderKind[] = ['fd', 'rd', 'insurance', 'loan', 'tax', 'swp', 'goal', 'watchdog', 'gov', 'gold'];
  const rows = (kindFilters.includes(filter as ReminderKind)
    ? filterReminders(all, filter as ReminderKind)
    : filterReminders(all, filter as 'all' | ReminderPriority));
  if (rows.length === 0) return '<p class="plan-assumptions">No reminders in this window. Add maturity/expiry dates in Profile to populate this list.</p>';
  return rows.map((r) => `
    <div style="display:flex;justify-content:space-between;gap:1rem;padding:0.4rem 0;border-bottom:1px solid var(--border-primary);">
      <span><strong>${escapeHtml(r.title)}</strong> <span class="plan-assumptions">${escapeHtml(r.detail)}</span></span>
      <span style="white-space:nowrap;">${escapeHtml(r.dueDate)}${r.amount !== undefined ? ` • ${formatCurrency(r.amount, 0)}` : ''} • ${escapeHtml(r.priority)}</span>
    </div>`).join('');
}

export function teardownPlan() {
  const el = document.getElementById(containerId);
  if (el) el.innerHTML = '';
}
