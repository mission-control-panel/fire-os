/**
 * Calculators Module
 * Provides financial calculators: Crash Protocol, Emergency Runway, SIP Pause
 */

import { formatCurrency } from '../../lib/formatters';
import { createFeatureContext, type FeatureContext } from '../../core/feature-context';
import './styles.css';
import { initTaxModule } from './tax';
import { calculateMonthlyWithdrawal, recordMonthlyWithdrawal, DEFAULT_FUND_BUCKETS } from './swp-scheduler';
import { compareFIScenarios, type FIScenarioInput, type FIScenarioResult } from './scenario-modeler';
import { sipPauseImpact } from '../../lib/calculations';
import { analyzeCrashProtocol, portfolioSafetyReport } from '../financial-safety/safety-engine';
import { projectInflation, debtPayoffMonths, fdLadderValue, rentVsBuy, salaryGrowth, seededMarketStress, withdrawalSequenceRisk } from './scenario-lab';
import { prepayImpact } from '../loans/loan-engine';

let activeContext = createFeatureContext();
let D = activeContext.state;

export function initCalculatorsModule(containerId: string, context: FeatureContext = activeContext) {
  activeContext = context;
  D = context.state;
  const container = document.getElementById(containerId);
  if (!container) return;
  renderCalculators(container, context);
  autoFetchNiftyData();
}

// Auto-fetch Nifty data on init
async function autoFetchNiftyData() {
  try {
    const niftyData = await activeContext.ports.marketData.fetchNifty();
    if (niftyData) {
      D.niftyHigh = niftyData.high52w;
      D.niftyData = niftyData;
      activeContext.portfolio.save(D, { sync: false });
      // Update form inputs if they exist
      setTimeout(() => {
        const niftyHighInput = document.getElementById('nifty-high') as HTMLInputElement;
        const niftyCurrentInput = document.getElementById('nifty-current') as HTMLInputElement;
        if (niftyHighInput) niftyHighInput.value = String(niftyData.high52w);
        if (niftyCurrentInput) niftyCurrentInput.value = String(niftyData.level);
      }, 100);
    }
  } catch {
    // Silently fail - user can click refresh button
  }
}

export function renderCalculators(container: HTMLElement, context: FeatureContext = activeContext) {
  activeContext = context;
  D = context.state;
  container.innerHTML = `
    <div class="calculators-container">
      <div class="calc-tabs">
<button class="calc-tab active" data-calc="crash">Crash Protocol</button>
        <button class="calc-tab" data-calc="tax-planner">Tax Planner</button>
        <button class="calc-tab" data-calc="swp-scheduler">SWP Scheduler</button>
        <button class="calc-tab" data-calc="scenario-compare">Scenario</button>
        <button class="calc-tab" data-calc="loan-prepay">Loan Prepay</button>
      </div>
      <p class="calc-info">Emergency runway and portfolio analytics live on the Dashboard (same engines).</p>

      <div id="crash" class="calc-panel active">
        ${renderCrashProtocol()}
      </div>
      <div id="tax-planner" class="calc-panel"></div>
      <div id="swp-scheduler" class="calc-panel">
        ${renderSWPScheduler()}
      </div>
      <div id="scenario-compare" class="calc-panel">
        ${renderScenarioCompare(context)}
        ${renderSIPPause()}
        ${renderScenarioLab()}
      </div>
      <div id="loan-prepay" class="calc-panel">
        ${renderLoanPrepay()}
      </div>
    </div>
  `;

  attachCalculatorHandlers(context);
  initTaxModule('tax-planner', context);
}

function renderCrashProtocol(): string {
  const safety = portfolioSafetyReport(D);
  const crashLevels = safety.crash.levels;
  const levelAmount = (trigger: number) => crashLevels.find(level => level.drawdownTriggerPercent === trigger)?.amount;
  const deploy10 = levelAmount(10);
  const deploy15 = levelAmount(15);
  const deploy25 = levelAmount(25);
  const defaultCrashFund = safety.crash.crashFund;
  const amountLabel = (amount: number | null | undefined) => amount === null || amount === undefined ? 'Unavailable' : formatCurrency(amount);

  return `
    <div class="calc-card">
      <h3>Market Crash Simulator</h3>
      <p class="calc-info">How much to deploy if market crashes?</p>

      <p class="calc-info">Available crash fund after preserving the emergency reserve: ${amountLabel(defaultCrashFund)}</p>

      <div class="crash-scenarios">
        <div class="scenario">
          <span class="scenario-label">10% Crash</span>
          <span class="scenario-value">${amountLabel(deploy10)}</span>
          <span class="scenario-desc">Invest to average down</span>
        </div>
        <div class="scenario">
          <span class="scenario-label">15% Crash</span>
          <span class="scenario-value">${amountLabel(deploy15)}</span>
          <span class="scenario-desc">Aggressive buy</span>
        </div>
        <div class="scenario">
          <span class="scenario-label">25% Crash</span>
          <span class="scenario-value">${amountLabel(deploy25)}</span>
          <span class="scenario-desc">Max deployment</span>
        </div>
      </div>

      <div class="calc-input-group">
        <label>Nifty 52W High (â‚¹)</label>
        <input type="number" id="nifty-high" value="${D.niftyHigh || ''}">
      </div>
      <div class="calc-input-group">
        <label>Current Nifty Level (â‚¹)</label>
        <input type="number" id="nifty-current" value="${D.niftyData?.level || ''}">
      </div>
      <p id="nifty-status" class="calc-info">${D.niftyData ? `${D.niftyData.status ?? 'legacy'} data from ${D.niftyData.source}. Updated: ${new Date(D.niftyData.timestamp).toLocaleString()}` : 'Live Nifty data unavailable. Enter both values manually before interpreting drawdown.'} ${safety.crash.status === 'available' ? `Reserve ${formatCurrency(safety.crash.reserveAmount ?? 0)} preserved.` : 'Reserve and deployment are unavailable until expenses and fresh valuations are known.'}</p>
      <button id="refresh-nifty-btn" class="btn-primary"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" style="vertical-align:-2px;margin-right:6px"><path d="M13 2 3 14h7l-1 8 10-12h-7z" stroke-linejoin="round"/></svg>Refresh Nifty</button>
    </div>
  `;
}

function renderSIPPause(): string {
  const totalSIPMonthly = Object.values(D.sip)
    .filter(sip => sip && sip.monthlyAmount)
    .reduce((sum, sip) => sum + (sip.monthlyAmount || 0), 0);

  return `
    <div class="calc-card">
      <h3>SIP Pause Impact Calculator</h3>
      <p class="calc-info">Cost of missing SIP contributions during downturns</p>

      <div class="calc-input-group">
        <label>Total Monthly SIP (â‚¹)</label>
        <input type="number" id="sip-monthly" value="${totalSIPMonthly}" placeholder="Enter monthly SIP total">
      </div>

      <div class="calc-input-group">
        <label>Pause Duration (months)</label>
        <input type="number" id="pause-months" min="1" max="60" value="6">
      </div>

      <div class="calc-input-group">
        <label>Expected Annual Return (%)</label>
        <input type="number" id="expected-return" min="0" max="50" value="12" step="0.1">
      </div>

      <button id="calculate-sip-btn" class="btn-primary">Calculate Impact</button>

      <div id="sip-result" class="calc-result" style="display: none;">
        <div class="result-item">
          <span class="label">Missed Contributions</span>
          <span id="missed-amount" class="value">â‚¹0</span>
        </div>
        <div class="result-item">
          <span class="label">Lost Growth (12 months)</span>
          <span id="lost-growth" class="value">â‚¹0</span>
        </div>
        <div class="result-item">
          <span class="label">Total Cost</span>
          <span id="total-cost" class="value">â‚¹0</span>
        </div>
      </div>
    </div>
  `;
}



function updateCrashScenarios() {
  const portfolioInput = document.getElementById('crash-portfolio') as HTMLInputElement;
  const portfolio = parseFloat(portfolioInput?.value || '0') || 0;

  const scenarioDiv = document.querySelector('#crash .crash-scenarios');
  if (scenarioDiv) {
    scenarioDiv.innerHTML = `
      <div class="scenario">
        <span class="scenario-label">10% Crash</span>
        <span class="scenario-value">${formatCurrency(portfolio * 0.1)}</span>
        <span class="scenario-desc">Invest to average down</span>
      </div>
      <div class="scenario">
        <span class="scenario-label">15% Crash</span>
        <span class="scenario-value">${formatCurrency(portfolio * 0.15)}</span>
        <span class="scenario-desc">Aggressive buy</span>
      </div>
      <div class="scenario">
        <span class="scenario-label">25% Crash</span>
        <span class="scenario-value">${formatCurrency(portfolio * 0.25)}</span>
        <span class="scenario-desc">Max deployment</span>
      </div>
    `;
  }
}

function attachCalculatorHandlers(context: FeatureContext) {
  // Tab switching
  document.querySelectorAll('.calc-tab').forEach((tab) => {
    tab.addEventListener('click', (e) => {
      const target = (e.target as HTMLElement).getAttribute('data-calc');
      if (!target) return;

      document.querySelectorAll('.calc-tab').forEach((t) => t.classList.remove('active'));
      (e.target as HTMLElement).classList.add('active');

      document.querySelectorAll('.calc-panel').forEach((p) => p.classList.remove('active'));
      document.getElementById(target)?.classList.add('active');
    });
  });

  // Crash Protocol
  document.getElementById('crash-portfolio')?.addEventListener('input', updateCrashScenarios);
  document.getElementById('refresh-nifty-btn')?.addEventListener('click', () => refreshNiftyData(context));

  // SIP Pause
  document.getElementById('calculate-sip-btn')?.addEventListener('click', calculateSIPPause);

  // Scenario Compare (read-only projection, never saves state)
  document.getElementById('compare-scenarios-btn')?.addEventListener('click', () => runScenarioCompare(context));
  document.getElementById('scenario-lab-inflation-btn')?.addEventListener('click', () => {
    const amount = parseFloat((document.getElementById('scenario-lab-amount') as HTMLInputElement).value);
    const rate = parseFloat((document.getElementById('scenario-lab-rate') as HTMLInputElement).value);
    const years = parseFloat((document.getElementById('scenario-lab-years') as HTMLInputElement).value);
    const result = projectInflation(amount, rate, years);
    const output = document.getElementById('scenario-lab-inflation-result');
    if (output) output.textContent = result === null ? 'Unavailable: check assumptions.' : `Inflation-adjusted value: ${formatCurrency(result)}`;
  });
  // Scenario Lab (read-only)
  const labNum = (id: string) => parseFloat((document.getElementById(id) as HTMLInputElement | null)?.value ?? '');
  const labOut = (text: string) => { const el = document.getElementById('lab-result'); if (el) el.textContent = text; };
  const unavailable = 'Unavailable: check assumptions (amounts â‰¥ 0, payment must beat monthly interest).';
  document.getElementById('lab-inflation-btn')?.addEventListener('click', () => {
    const r = projectInflation(labNum('lab-amount'), labNum('lab-rate'), labNum('lab-years'));
    labOut(r === null ? unavailable : `Inflation-adjusted value: ${formatCurrency(r)}`);
  });
  document.getElementById('lab-debt-btn')?.addEventListener('click', () => {
    const r = debtPayoffMonths(labNum('lab-amount'), labNum('lab-rate'), labNum('lab-payment'));
    labOut(r === null ? unavailable : `Debt payoff: ${r} months at ${formatCurrency(labNum('lab-payment'))}/mo.`);
  });
  document.getElementById('lab-fd-btn')?.addEventListener('click', () => {
    const r = fdLadderValue(labNum('lab-amount'), labNum('lab-rate'), labNum('lab-years'));
    labOut(r === null ? unavailable : `FD ladder value (quarterly compounding): ${formatCurrency(r)}`);
  });
  document.getElementById('lab-rentbuy-btn')?.addEventListener('click', () => {
    const r = rentVsBuy({ monthlyRent: labNum('lab-rent'), annualRentIncreasePercent: labNum('lab-rate'), homePrice: labNum('lab-home-price'), downPayment: labNum('lab-down-payment'), annualHomeGrowthPercent: labNum('lab-home-growth'), years: labNum('lab-years') });
    labOut(r === null ? unavailable : `Rent cost ${formatCurrency(r.rentCost)} vs home value ${formatCurrency(r.homeValue)} (equity over loan ${formatCurrency(r.equity)}).`);
  });
  document.getElementById('lab-salary-btn')?.addEventListener('click', () => {
    const r = salaryGrowth(labNum('lab-amount'), labNum('lab-rate'), labNum('lab-years'));
    labOut(r === null ? unavailable : `Salary path: ${r.map((v) => formatCurrency(v)).join(' â†’ ')}`);
  });
  document.getElementById('lab-stress-btn')?.addEventListener('click', () => {
    const r = seededMarketStress(labNum('lab-amount'), labNum('lab-rate'), labNum('lab-volatility'), labNum('lab-years'), labNum('lab-seed'));
    labOut(r === null ? unavailable : `Seeded stress path ends at ${formatCurrency(r[r.length - 1])} (min ${formatCurrency(Math.min(...r))}). Same seed = same path.`);
  });
  document.getElementById('lab-withdrawal-btn')?.addEventListener('click', () => {
    const r = withdrawalSequenceRisk(labNum('lab-amount'), labNum('lab-payment') * 12, labNum('lab-rate'), labNum('lab-years'), labNum('lab-seed'));
    labOut(r === null ? unavailable : r.depleted ? `Corpus depleted under this seeded path (ending ${formatCurrency(r.endingCorpus)}).` : `Corpus survives: ending ${formatCurrency(r.endingCorpus)}.`);
  });
  document.getElementById('prepay-run-btn')?.addEventListener('click', () => {
    const key = (document.getElementById('prepay-loan') as HTMLSelectElement | null)?.value ?? '';
    const liability = D.liabilities?.[key];
    const out = document.getElementById('prepay-result');
    if (!liability || !out) return;
    const r = prepayImpact(liability, labNum('prepay-amount'));
    out.textContent = r.monthsWithoutPrepay === null
      ? 'Unavailable: set the loan rate and EMI in Profile â†’ Liabilities first.'
      : `Without prepay: ${r.monthsWithoutPrepay} months, ${formatCurrency(r.interestWithoutPrepay ?? 0)} interest. With prepay: ${r.monthsWithPrepay} months, ${formatCurrency(r.interestWithPrepay ?? 0)} interest. Saved: ${formatCurrency(r.interestSaved ?? 0)} and ${r.monthsSaved} months.`;
  });
  document.getElementById('copy-scenario-a-btn')?.addEventListener('click', () => {
    copyScenarioInputs('a', 'b');
    announceScenarioStatus('Scenario A copied to Scenario B.');
  });
  document.getElementById('reset-scenarios-btn')?.addEventListener('click', () => {
    resetScenarioInputs(context);
    announceScenarioStatus('Scenario inputs reset to defaults.');
  });

  // SWP Scheduler handlers
  document.getElementById('save-swp-btn')?.addEventListener('click', () => {
    const enabledInput = document.getElementById('swp-enabled') as HTMLInputElement;
    const amountInput = document.getElementById('swp-amount') as HTMLInputElement;
    const startDateInput = document.getElementById('swp-start-date') as HTMLInputElement;

    const enabled = enabledInput?.checked ?? false;
    const amount = parseFloat(amountInput?.value || '0') || 0;
    const startDate = startDateInput?.value ? `${startDateInput.value}-01` : '';

    if (amount <= 0) {
      context.ports.ui.showToast('Please enter a valid positive monthly amount', 3000, 'warning');
      return;
    }

    if (!D.swpSchedule) {
      D.swpSchedule = { enabled: false, startDate: '', monthlyAmount: 0, rate: 3, autoExecute: false };
    }

    D.swpSchedule.enabled = enabled;
    D.swpSchedule.monthlyAmount = amount;
    D.swpSchedule.startDate = startDate;

    context.portfolio.save(D);

    context.ports.ui.showToast('SWP config saved successfully', 3000, 'success');
  });

  document.getElementById('trigger-swp-btn')?.addEventListener('click', async () => {
    const triggerBtn = document.getElementById('trigger-swp-btn') as HTMLButtonElement;
    if (triggerBtn) {
      triggerBtn.disabled = true;
      triggerBtn.textContent = 'â³ Executing...';
    }
    try {
      if (!D.swpSchedule || !D.swpSchedule.enabled) {
        context.ports.ui.showToast('Please enable SWP and save config first', 3000, 'warning');
        return;
      }
      const plan = calculateMonthlyWithdrawal(D);
      if (plan.status !== 'ready') throw new Error(plan.reason || 'Withdrawal is not safe to simulate');
      const target = D.swpSchedule.monthlyAmount;
      if (plan.actualAmount > 0 && plan.actualAmount < target) {
        context.ports.ui.showToast(
          `Preview: â‚¹${Math.round(plan.actualAmount).toLocaleString('en-IN')} available (shortfall of â‚¹${Math.round(target - plan.actualAmount).toLocaleString('en-IN')})`,
          5000,
          'warning',
        );
      } else {
        context.ports.ui.showToast(`Preview only: â‚¹${Math.round(plan.actualAmount).toLocaleString('en-IN')} would be withdrawn`, 3000, 'success');
      }
    } catch {
      context.ports.ui.showToast('Withdrawal execution failed', 3000, 'error');
    } finally {
      if (triggerBtn) {
        triggerBtn.disabled = false;
        triggerBtn.textContent = 'Simulate Withdrawal';
      }
    }
  });

  document.getElementById('record-swp-btn')?.addEventListener('click', async () => {
    const button = document.getElementById('record-swp-btn') as HTMLButtonElement;
    if (button) button.disabled = true;
    try {
      const result = await recordMonthlyWithdrawal(D);
      await context.portfolio.save(D, { awaitCloud: true });
      context.ports.ui.showToast(
        result.status === 'duplicate'
          ? 'Withdrawal already recorded; no duplicate was applied'
          : `Withdrawal recorded for â‚¹${Math.round(result.actualAmount).toLocaleString('en-IN')}`,
        4000,
        result.status === 'duplicate' ? 'warning' : 'success',
      );
    } catch (error) {
      context.ports.ui.showToast(error instanceof Error ? error.message : 'Withdrawal could not be recorded', 4000, 'error');
    } finally {
      if (button) button.disabled = false;
    }
  });
}

async function refreshNiftyData(context: FeatureContext = activeContext) {
  try {
    context.ports.ui.showToast('âŸ³ Fetching Nifty data...', 2000);

    // Fetch fresh Nifty data from API
    const niftyData = await context.ports.marketData.fetchNifty();
    if (!niftyData) {
      const status = document.getElementById('nifty-status');
      if (status) status.textContent = 'Live Nifty data unavailable. Enter both values manually before interpreting drawdown.';
      context.ports.ui.showToast('Failed to fetch Nifty data. Enter manually.', 2000, 'error');
      return;
    }

    // Update D state and form inputs
    D.niftyHigh = niftyData.high52w;
    D.niftyData = niftyData;
    context.portfolio.save(D, { sync: false });

    const niftyHighInput = document.getElementById('nifty-high') as HTMLInputElement;
    const niftyCurrentInput = document.getElementById('nifty-current') as HTMLInputElement;

    if (niftyHighInput) niftyHighInput.value = String(niftyData.high52w);
    if (niftyCurrentInput) niftyCurrentInput.value = String(niftyData.level);
    const status = document.getElementById('nifty-status');
    if (status) status.textContent = `${niftyData.status ?? 'legacy'} data from ${niftyData.source}. Updated: ${new Date(niftyData.timestamp).toLocaleString()}`;

    // Recalculate crash scenarios
    const highVal = niftyData.high52w;
    const currentVal = niftyData.level;
    const drawdown = ((highVal - currentVal) / highVal) * 100;
    const safety = portfolioSafetyReport(D);
    const crash = analyzeCrashProtocol({ liquidity: safety.liquidity, currentDrawdownPercent: safety.marketDataFresh ? drawdown : null });
    const amountLabel = (amount: number | null | undefined) => amount === null || amount === undefined ? 'Unavailable' : formatCurrency(amount);
    const amountFor = (trigger: number) => crash.levels.find(level => level.drawdownTriggerPercent === trigger)?.amount;

    const crashPanel = document.getElementById('crash');
    if (crashPanel) {
      const scenarioDiv = crashPanel.querySelector('.crash-scenarios');
      if (scenarioDiv) {
        scenarioDiv.innerHTML = `
          <div class="scenario-info">
            <p><strong>Nifty: ${currentVal} | 52W High: ${highVal}</strong></p>
            <p><strong>Current Drawdown: ${drawdown.toFixed(0)}%</strong></p>
            <p style="font-size: 12px; color: #666;">${niftyData.status ?? 'legacy'} data from ${niftyData.source}. Updated: ${new Date(niftyData.timestamp).toLocaleString()}</p>
          </div>
          <div class="scenario">
            <span class="scenario-label">10% Crash Deploy</span>
            <span class="scenario-value">${amountLabel(amountFor(10))}</span>
            <span class="scenario-desc">Average down position</span>
          </div>
          <div class="scenario">
            <span class="scenario-label">15% Crash Deploy</span>
            <span class="scenario-value">${amountLabel(amountFor(15))}</span>
            <span class="scenario-desc">Aggressive buy</span>
          </div>
          <div class="scenario">
            <span class="scenario-label">25% Crash Deploy</span>
            <span class="scenario-value">${amountLabel(amountFor(25))}</span>
            <span class="scenario-desc">Max deployment</span>
          </div>
        `;
      }
    }

    context.ports.ui.showToast(`Nifty fetched: ${currentVal}`, 2000, 'success');
  } catch {
    context.ports.ui.showToast('Failed to fetch Nifty data', 2000, 'error');
  }
}

function calculateSIPPause() {
  const monthlyInput = document.getElementById('sip-monthly') as HTMLInputElement;
  const pauseInput = document.getElementById('pause-months') as HTMLInputElement;
  const returnInput = document.getElementById('expected-return') as HTMLInputElement;

  const monthly = parseFloat(monthlyInput?.value || '0') || 0;
  const months = parseInt(pauseInput?.value || '0') || 0;
  const annualReturn = parseFloat(returnInput?.value || '12') || 12;

  const { missedContributions: missedAmount, lostGrowth, totalCost } = sipPauseImpact(
    monthly,
    months,
    annualReturn / 100,
  );

  const resultDiv = document.getElementById('sip-result');
  if (resultDiv) {
    (document.getElementById('missed-amount') as HTMLElement).textContent = `${formatCurrency(missedAmount)}`;
    (document.getElementById('lost-growth') as HTMLElement).textContent = `${formatCurrency(lostGrowth)}`;
    (document.getElementById('total-cost') as HTMLElement).textContent = `${formatCurrency(totalCost)}`;
    resultDiv.style.display = 'block';
  }
}

function renderSWPScheduler(): string {
  const swp = D.swpSchedule || { enabled: false, startDate: '', monthlyAmount: 0, rate: 3 };
  const fundBuckets = D.fundBuckets ?? DEFAULT_FUND_BUCKETS;
  const fundOrder = fundBuckets.map((b: { id: string }) => b.id);
  const preview = calculateMonthlyWithdrawal(D);
  const previewMessage =
    preview.status === 'ready'
      ? `Fresh-NAV preview: ${formatCurrency(preview.actualAmount)}${preview.shortfall > 0 ? `; shortfall ${formatCurrency(preview.shortfall)}` : ''}.`
      : `Preview unavailable: ${preview.reason ?? 'withdrawal is not ready'}.`;

  return `
    <div class="calc-card">
      <h3>SWP Scheduler</h3>
      <p class="calc-info">Schedule your post-retirement withdrawals using FIFO redemption strategy.</p>

      <div class="form-group margin-bottom-1-5">
        <label class="flex-align-center gap-0-5 cursor-pointer">
          <input type="checkbox" id="swp-enabled" ${swp.enabled ? 'checked' : ''}>
          <span class="font-medium text-white">Enable SWP Automation</span>
        </label>
      </div>

      <div class="calc-input-group margin-bottom-1-5">
        <label for="swp-amount">Monthly Withdrawal Amount (â‚¹)</label>
        <input type="number" id="swp-amount" value="${swp.monthlyAmount ?? 0}" min="0">
      </div>

      <div class="calc-input-group margin-bottom-1-5">
        <label for="swp-start-date">SWP Start Date (Month)</label>
        <input type="month" id="swp-start-date" value="${swp.startDate ? swp.startDate.substring(0, 7) : ''}">
      </div>

      <div class="calc-input-group margin-bottom-1-5">
        <label>Fund Redemption Order</label>
        <select id="fund-order" multiple style="height: 120px;">
          ${fundBuckets.map((b) => `<option value="${b.id}" ${fundOrder.indexOf(b.id) >= 0 ? 'selected' : ''}>${b.label || b.id}</option>`).join('')}
        </select>
      </div>

      <div class="calc-input-group margin-bottom-1-5">
        <label>Projected Monthly Withdrawal</label>
        <input type="number" value="${swp.monthlyAmount ?? 0}" readonly>
      </div>

      <div class="flex flex-row gap-4">
        <button id="save-swp-btn" class="btn btn-primary">Save SWP Config</button>
        <button id="trigger-swp-btn" class="btn btn-secondary">Simulate Withdrawal</button>
        <button id="record-swp-btn" class="btn btn-secondary">Record Withdrawal</button>
      </div>

      <div class="mt-4">
        <h4>Withdrawal Preview</h4>
        <p class="calc-info" role="status">${escapeHtml(previewMessage)}</p>
      </div>
    </div>
  `;
}

function renderScenarioCompare(context: FeatureContext): string {
  const { netWorth } = context.ports.calculations.totalNetWorth(D);
  const fiGoal = D.profile.fiTarget || 55_000_000;
  const currentAge = D.profile.age || 25;
  const monthlySip = Object.values(D.sip).reduce((sum, sip) => sum + (sip.monthlyAmount || 0), 0);

  const scenarioColumn = (key: 'a' | 'b', name: string, ret: number, stepUp: number): string => `
    <div class="compare-scenario">
      <div class="calc-input-group">
        <label for="cmp-${key}-label">Scenario name</label>
        <input type="text" id="cmp-${key}-label" value="${escapeHtml(name)}">
      </div>
      <div class="compare-assumptions">
        <div class="calc-input-group">
          <label for="cmp-${key}-corpus">Current corpus (â‚¹)</label>
          <input type="number" id="cmp-${key}-corpus" min="0" value="${Math.round(netWorth)}">
        </div>
        <div class="calc-input-group">
          <label for="cmp-${key}-sip">Monthly SIP (â‚¹)</label>
          <input type="number" id="cmp-${key}-sip" min="0" value="${monthlySip}">
        </div>
        <div class="calc-input-group">
          <label for="cmp-${key}-ret">Expected annual return (%)</label>
          <input type="number" id="cmp-${key}-ret" min="0" max="50" step="0.1" value="${ret}">
        </div>
        <div class="calc-input-group">
          <label for="cmp-${key}-stepup">Annual SIP step-up (%)</label>
          <input type="number" id="cmp-${key}-stepup" min="0" max="50" step="0.1" value="${stepUp}">
        </div>
        <div class="calc-input-group">
          <label for="cmp-${key}-goal">FI goal (â‚¹)</label>
          <input type="number" id="cmp-${key}-goal" min="1" value="${fiGoal}">
        </div>
        <div class="calc-input-group">
          <label for="cmp-${key}-age">Current age</label>
          <input type="number" id="cmp-${key}-age" min="0" step="1" value="${currentAge}">
        </div>
      </div>
    </div>
  `;

  return `
    <div class="calc-card">
      <h3>Scenario Comparison</h3>
      <p class="calc-info">Compare two FI plans side by side. Outputs below are projections (estimates) based on the assumptions you enter â€” not guaranteed or actual returns.</p>

      <div class="compare-grid">
        ${scenarioColumn('a', 'Balanced', 15, 10)}
        ${scenarioColumn('b', 'Conservative', 10, 5)}
      </div>

      <button id="compare-scenarios-btn" class="btn btn-primary">Compare Scenarios</button>
      <button id="copy-scenario-a-btn" class="btn btn-secondary">Copy A to B</button>
      <button id="reset-scenarios-btn" class="btn btn-secondary">Reset scenarios</button>

      <div id="compare-result" class="calc-result" aria-live="polite">
        <p class="calc-info" style="margin-bottom: 0;" aria-live="polite">Enter assumptions and press Compare Scenarios to see projections.</p>
      </div>
      <div class="scenario-lab-mini">
        <h4>Scenario Lab preview</h4>
        <p class="calc-info">Deterministic calculators are isolated and read-only; outputs are estimates, not guarantees.</p>
        <div class="compare-assumptions">
          <label>Amount<input id="scenario-lab-amount" type="number" min="0" value="100000"></label>
          <label>Annual inflation %<input id="scenario-lab-rate" type="number" min="-100" value="6"></label>
          <label>Years<input id="scenario-lab-years" type="number" min="0" value="10"></label>
        </div>
        <button id="scenario-lab-inflation-btn" class="btn btn-secondary">Project inflation</button>
        <p id="scenario-lab-inflation-result" class="calc-info" aria-live="polite">Enter assumptions and run a preview.</p>
      </div>
    </div>
  `;
}

function copyScenarioInputs(source: 'a' | 'b', target: 'a' | 'b') {
  for (const field of ['label', 'corpus', 'sip', 'ret', 'stepup', 'goal', 'age']) {
    const from = document.getElementById(`cmp-${source}-${field}`) as HTMLInputElement | null;
    const to = document.getElementById(`cmp-${target}-${field}`) as HTMLInputElement | null;
    if (from && to) to.value = from.value;
  }
}

function resetScenarioInputs(context: FeatureContext) {
  const { netWorth } = context.ports.calculations.totalNetWorth(D);
  const fiGoal = D.profile.fiTarget || 55_000_000;
  const currentAge = D.profile.age || 25;
  const monthlySip = Object.values(D.sip).reduce((sum, sip) => sum + (sip.monthlyAmount || 0), 0);
  const defaults: Record<string, string | number> = {
    'cmp-a-label': 'Balanced', 'cmp-a-corpus': Math.round(netWorth), 'cmp-a-sip': monthlySip,
    'cmp-a-ret': 15, 'cmp-a-stepup': 10, 'cmp-a-goal': fiGoal, 'cmp-a-age': currentAge,
    'cmp-b-label': 'Conservative', 'cmp-b-corpus': Math.round(netWorth), 'cmp-b-sip': monthlySip,
    'cmp-b-ret': 10, 'cmp-b-stepup': 5, 'cmp-b-goal': fiGoal, 'cmp-b-age': currentAge,
  };
  for (const [id, value] of Object.entries(defaults)) {
    const input = document.getElementById(id) as HTMLInputElement | null;
    if (input) input.value = String(value);
  }
  const result = document.getElementById('compare-result');
  if (result) result.innerHTML = '<p class="calc-info" style="margin-bottom: 0;">Enter assumptions and press Compare Scenarios to see projections.</p>';
}

function announceScenarioStatus(message: string) {
  const result = document.getElementById('compare-result');
  if (result) result.setAttribute('aria-label', message);
}

function runScenarioCompare(context: FeatureContext) {
  const readNumber = (id: string): number =>
    parseFloat((document.getElementById(id) as HTMLInputElement | null)?.value ?? '');
  const readLabel = (id: string): string =>
    ((document.getElementById(id) as HTMLInputElement | null)?.value ?? '').trim();

  const scenarios: FIScenarioInput[] = (['a', 'b'] as const).map((key) => ({
    label: readLabel(`cmp-${key}-label`) || `Scenario ${key.toUpperCase()}`,
    currentCorpus: readNumber(`cmp-${key}-corpus`),
    monthlySip: readNumber(`cmp-${key}-sip`),
    annualStepUpPercent: readNumber(`cmp-${key}-stepup`),
    annualReturnPercent: readNumber(`cmp-${key}-ret`),
    fiGoal: readNumber(`cmp-${key}-goal`),
    currentAge: readNumber(`cmp-${key}-age`),
  }));

  const results = compareFIScenarios(scenarios);
  const skipped = scenarios.length - results.length;
  if (skipped > 0) {
    context.ports.ui.showToast(`${skipped} scenario(s) skipped: invalid assumptions`, 3000, 'warning');
  }
  renderCompareResults(results, skipped);
}

function renderCompareResults(results: FIScenarioResult[], skipped: number) {
  const resultDiv = document.getElementById('compare-result');
  if (!resultDiv) return;

  if (results.length === 0) {
    resultDiv.innerHTML =
      '<p class="calc-info" style="margin-bottom: 0;">No valid scenarios. Assumptions must be non-negative and the FI goal must be above zero.</p>';
    return;
  }

  const row = (metric: string, cells: string[]): string =>
    `<tr><td>${metric}</td>${cells.map((cell) => `<td>${cell}</td>`).join('')}</tr>`;

  resultDiv.innerHTML = `
    <table class="compare-table">
      <thead>
        <tr><th>Projection (estimate)</th>${results.map((r) => `<th>${escapeHtml(r.label)}</th>`).join('')}</tr>
      </thead>
      <tbody>
        ${row('Estimated months to goal', results.map((r) => (r.unreachable ? 'Not reachable' : String(r.monthsToGoal))))}
        ${row('Estimated age at goal', results.map((r) => (r.unreachable ? 'Not reachable' : r.ageAtGoal!.toFixed(1))))}
        ${row('Projected corpus (estimate)', results.map((r) => formatCurrency(r.projectedCorpus)))}
        ${row(
          'Assumptions used',
          results.map(
            (r) =>
              `${r.assumptions.annualReturnPercent}% p.a. â€¢ ${r.assumptions.annualStepUpPercent}% step-up â€¢ ${formatCurrency(r.assumptions.monthlySip)}/mo SIP`,
          ),
        )}
      </tbody>
    </table>
    <p class="compare-disclaimer">Estimates only: projections assume the constant annual return and step-up shown above. Actual market returns will differ; these are not guaranteed or actual returns.${skipped > 0 ? ` ${skipped} scenario(s) skipped due to invalid assumptions.` : ''}</p>
  `;
}

function labField(id: string, label: string, value: string, step = 'any'): string {
  return `<div class="calc-input-group"><label for="${id}">${label}</label><input type="number" id="${id}" step="${step}" value="${value}"></div>`;
}

function renderScenarioLab(): string {
  return `
    <div class="calc-card">
      <h3>Scenario Lab</h3>
      <p class="calc-info">Deterministic, read-only calculators. Outputs are estimates from your assumptions, not guarantees. Nothing here saves to your portfolio.</p>
      <div class="compare-assumptions">
        ${labField('lab-amount', 'Amount (â‚¹)', '100000')}
        ${labField('lab-rate', 'Annual rate (%)', '6')}
        ${labField('lab-years', 'Years', '10')}
        ${labField('lab-payment', 'Monthly payment (â‚¹)', '10000')}
        ${labField('lab-rent', 'Monthly rent (â‚¹)', '20000')}
        ${labField('lab-home-price', 'Home price (â‚¹)', '8000000')}
        ${labField('lab-down-payment', 'Down payment (â‚¹)', '1600000')}
        ${labField('lab-home-growth', 'Home growth (% p.a.)', '6')}
        ${labField('lab-volatility', 'Volatility (% p.a.)', '15')}
        ${labField('lab-seed', 'Seed', '42', '1')}
      </div>
      <div style="display:flex;gap:0.5rem;flex-wrap:wrap;margin-top:0.75rem;">
        <button id="lab-inflation-btn" class="btn btn-secondary" type="button">Inflation</button>
        <button id="lab-debt-btn" class="btn btn-secondary" type="button">Debt payoff</button>
        <button id="lab-fd-btn" class="btn btn-secondary" type="button">FD ladder</button>
        <button id="lab-rentbuy-btn" class="btn btn-secondary" type="button">Rent vs buy</button>
        <button id="lab-salary-btn" class="btn btn-secondary" type="button">Salary growth</button>
        <button id="lab-stress-btn" class="btn btn-secondary" type="button">Market stress</button>
        <button id="lab-withdrawal-btn" class="btn btn-secondary" type="button">Withdrawal risk</button>
      </div>
      <p id="lab-result" class="calc-info" aria-live="polite">Enter assumptions and run a calculator.</p>
    </div>`;
}

function renderLoanPrepay(): string {
  const loans = Object.entries(D.liabilities ?? {}).filter(([, l]) => l.amount > 0);
  const options = loans.map(([key, l]) => `<option value="${escapeHtml(key)}">${escapeHtml(l.name || key)} â€” ${formatCurrency(l.amount)}</option>`).join('');
  return `
    <div class="calc-card">
      <h3>Loan Prepayment</h3>
      <p class="calc-info">Estimate months and interest saved by a one-time prepayment. Uses the loan's rate and EMI from Profile â†’ Liabilities; read-only.</p>
      ${loans.length ? `
      <div class="compare-assumptions">
        <div class="calc-input-group"><label for="prepay-loan">Loan</label><select id="prepay-loan">${options}</select></div>
        ${labField('prepay-amount', 'Prepay amount (â‚¹)', '100000')}
      </div>
      <button id="prepay-run-btn" class="btn btn-primary" type="button">Calculate prepayment impact</button>
      <p id="prepay-result" class="calc-info" aria-live="polite">Pick a loan and run the calculation.</p>` : '<p class="calc-info">No loans recorded. Add one in Profile â†’ Liabilities with rate and EMI to use this calculator.</p>'}
    </div>`;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character] || character);
}


