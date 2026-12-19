import type { FireOSState } from '../../types/state';
import { checkWatchdogRules, fiProgress } from '../../core/feature-ports';
import { portfolioSafetyReport } from '../financial-safety/safety-engine';
import { assessInsuranceNeeds, goalShortfallForInsurance, safeInsuranceSum } from '../insurance/insurance-planning';

export interface HealthAssessment {
  status: 'green' | 'yellow' | 'red';
  headline: string;
  details: string[];
  dimensions: {
    fiProgress: 'green' | 'yellow' | 'red';
    protection: 'green' | 'yellow' | 'red';
    liquidity: 'green' | 'yellow' | 'red';
    savingsRate: 'green' | 'yellow' | 'red';
    portfolioHealth: 'green' | 'yellow' | 'red';
  };
}

export function assessHealth(state: FireOSState): HealthAssessment {
  const fi = fiProgress(state);
  // Default assumptions for missing values to avoid crashes
  const annualIncome = state.profile.monthlyIncome ? state.profile.monthlyIncome * 12 : 0;
  const safety = portfolioSafetyReport(state);
  const outstandingDebt = safeInsuranceSum(Object.values(state.liabilities ?? {}).map((liability) => Math.max(0, liability.amount || 0)));
  const futureGoalShortfall = goalShortfallForInsurance(state);
  
  // Dimensions
  let fiStatus: 'green' | 'yellow' | 'red' = 'green';
  let fiDetail = 'FI target is on track.';
  if ((fi.fiTarget ?? 0) > 0 && fi.currentCorpus <= 0) {
    fiStatus = 'yellow';
    fiDetail = 'FI progress has not started yet; add a savings plan or review your target.';
  } else if ((fi.fiTarget ?? 0) > 0 && fi.currentCorpus > 0) {
    if (fi.progressPercent < 10) {
       fiStatus = 'yellow';
       fiDetail = 'FI progress is low, consider reviewing growth rate.';
    }
  } else if (fi.fiTarget === null || fi.fiTarget === 0) {
    fiStatus = 'yellow';
    fiDetail = 'FI target is not configured.';
  }

  let protectionStatus: 'green' | 'yellow' | 'red' = 'green';
  let protectionDetail = 'Insurance coverage adequate.';
  const ins = state.insurance;
  const insuranceNeeds = ins ? assessInsuranceNeeds({
    annualIncome,
    dependents: Math.max(0, ins.health.familySize - 1),
    outstandingDebt,
    futureGoalShortfall,
    accessibleAssets: safety.liquidity.status === 'available' ? safety.liquidity.accessibleValue : null,
    familySize: ins.health.familySize,
    currentTermCover: ins.termLife.currentCover,
    currentHealthCover: ins.health.currentCover,
    legacyTermExpiryDate: ins.termLife.expiryDate,
    legacyHealthExpiryDate: ins.health.expiryDate,
    policies: ins.policies,
  }) : null;
  if (!ins || (insuranceNeeds?.currentTermCover === 0 && insuranceNeeds.currentHealthCover === 0)) {
    protectionStatus = 'red';
    protectionDetail = 'No insurance data configured.';
  } else if (insuranceNeeds) {
    if (insuranceNeeds.status === 'insufficient-data') {
      protectionStatus = 'yellow';
      protectionDetail = 'Refresh debt, goal and accessible-asset data before relying on the insurance gap.';
    } else if (insuranceNeeds.termGap !== null && (insuranceNeeds.termGap > 0 || insuranceNeeds.healthGap > 0)) {
      protectionStatus = 'yellow';
      protectionDetail = `Insurance gap detected. Need term cover of ₹${Math.round((insuranceNeeds.requiredTermCover ?? 0) / 100000)}L and health cover of ₹${Math.round(insuranceNeeds.requiredHealthCover / 100000)}L.`;
    }
  }

  let savingsStatus: 'green' | 'yellow' | 'red' = 'green';
  let savingsDetail = 'Savings rate is excellent (>30%).';
  if (annualIncome > 0 && state.profile.monthlyExpenses > 0) {
    const monthlyExpenses = (state.profile.monthlyExpenses || 0) * 12;
    const savingsRate = (annualIncome - monthlyExpenses) / annualIncome;
    if (savingsRate < 0.15) {
      savingsStatus = 'red';
      savingsDetail = `Savings rate is critically low at ${Math.round(savingsRate * 100)}%.`;
    } else if (savingsRate < 0.3) {
      savingsStatus = 'yellow';
      savingsDetail = `Savings rate is ${Math.round(savingsRate * 100)}%, aiming for >30%.`;
    } else {
      savingsDetail = `Savings rate is healthy at ${Math.round(savingsRate * 100)}%.`;
    }
  } else if (annualIncome > 0) {
    savingsStatus = 'yellow';
    savingsDetail = 'Add essential monthly expenses to calculate savings rate.';
  } else {
    savingsStatus = 'red';
    savingsDetail = 'No income data configured.';
  }

  const liquidity = safety.liquidity;
  let liquidityStatus: 'green' | 'yellow' | 'red' = 'yellow';
  let liquidityDetail = 'Liquidity is not fully assessable yet.';
  if (liquidity.status === 'available' && liquidity.runwayMonths !== null) {
    if (liquidity.runwayMonths < 6) liquidityStatus = 'red';
    else if (liquidity.runwayMonths >= 12) liquidityStatus = 'green';
    liquidityDetail = `${liquidity.runwayMonths.toFixed(1)} months of essential-expense runway from accessible assets.`;
  } else if (liquidity.reason === 'expenses-missing') {
    liquidityDetail = 'Add essential monthly expenses to calculate emergency runway.';
  } else if (liquidity.reason === 'valuation-missing') {
    liquidityDetail = 'Refresh or manually value assets before relying on runway.';
  }

  let portfolioStatus: 'green' | 'yellow' | 'red' = 'green';
  let portfolioDetail = 'No active watchdog alerts.';
  const alerts = checkWatchdogRules(state.watchdogRules ?? []);

  if (alerts.length > 0) {
    const hasCritical = alerts.some(a => a.severity === 'critical');
    const hasHigh = alerts.some(a => a.severity === 'high');
    if (hasCritical || hasHigh) {
      portfolioStatus = 'red';
      portfolioDetail = 'Critical or High severity watchdog alerts active!';
    } else {
      portfolioStatus = 'yellow';
      portfolioDetail = 'Minor watchdog alerts active.';
    }
  }

  // Aggregate Status
  const statuses = [fiStatus, protectionStatus, liquidityStatus, savingsStatus, portfolioStatus];
  let overall: 'green' | 'yellow' | 'red' = 'green';
  if (statuses.includes('red')) overall = 'red';
  else if (statuses.includes('yellow')) overall = 'yellow';

  let headline = 'All systems go. No immediate action needed.';
  if (overall === 'red') headline = 'Critical attention required in your plan.';
  else if (overall === 'yellow') headline = 'Some areas need review.';

  return {
    status: overall,
    headline,
    details: [fiDetail, protectionDetail, liquidityDetail, savingsDetail, portfolioDetail],
    dimensions: {
      fiProgress: fiStatus,
      protection: protectionStatus,
      liquidity: liquidityStatus,
      savingsRate: savingsStatus,
      portfolioHealth: portfolioStatus,
    }
  };
}

export function renderHealthStatusBanner(state: FireOSState): string {
  const assessment = assessHealth(state);
  
  // Icon based on status using Lucide/Heroicons standard SVG paths
  const iconMap = {
    green: `<svg class="health-icon health-icon--green" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:24px;height:24px;"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>`,
    yellow: `<svg class="health-icon health-icon--yellow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:24px;height:24px;"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>`,
    red: `<svg class="health-icon health-icon--red" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:24px;height:24px;"><polygon points="7.86 2 16.14 2 22 7.86 22 16.14 16.14 22 7.86 22 2 16.14 2 7.86 7.86 2"></polygon><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>`
  };

  const dimLabels = {
    fiProgress: 'FI Progress',
    protection: 'Protection',
    liquidity: 'Liquidity',
    savingsRate: 'Savings Rate',
    portfolioHealth: 'Portfolio Health'
  };

  const detailsHtml = assessment.details.map((detail, idx) => {
    const dimKey = Object.keys(assessment.dimensions)[idx] as keyof typeof assessment.dimensions;
    const dimStatus = assessment.dimensions[dimKey];
    return `
      <div class="health-detail-row">
        <span class="health-detail-indicator indicator--${dimStatus}"></span>
        <span class="health-detail-label">${dimLabels[dimKey]}:</span>
        <span class="health-detail-text">${detail}</span>
      </div>
    `;
  }).join('');

  return `
    <div class="health-banner health-banner--${assessment.status}">
      <button type="button" class="health-banner-header cursor-pointer" id="health-banner-toggle" aria-expanded="false" aria-controls="health-banner-details" style="display:flex; justify-content:space-between; align-items:center; width:100%; text-align:left;">
        <span class="health-banner-title" style="display:flex; align-items:center; gap:0.5rem; font-family:'Fira Code', monospace;">
          ${iconMap[assessment.status]}
          <span>${assessment.headline}</span>
        </span>
        <span class="health-banner-chevron" style="transition: transform 0.3s ease;">▼</span>
      </button>
      <div class="health-banner-details" id="health-banner-details" style="display: none; margin-top: 1rem; border-top: 1px solid rgba(255,255,255,0.1); padding-top: 1rem;">
        ${detailsHtml}
      </div>
    </div>
  `;
}

export function attachHealthBannerListeners(): void {
  const toggle = document.getElementById('health-banner-toggle');
  const details = document.getElementById('health-banner-details');
  const chevron = toggle?.querySelector('.health-banner-chevron') as HTMLElement;
  
  if (toggle && details && chevron) {
    toggle.addEventListener('click', () => {
      const isHidden = details.style.display === 'none';
      details.style.display = isHidden ? 'block' : 'none';
      chevron.style.transform = isHidden ? 'rotate(180deg)' : 'rotate(0deg)';
      toggle.setAttribute('aria-expanded', String(isHidden));
    });
  }
}
