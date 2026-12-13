import {
  fetchNAV,
  fetchNifty,
  fetchCurrencyRate,
  convertCurrency,
  getNAVCacheMap,
  fetchNiftyHistory,
  fetchNAVHistory,
  fetchGoldSpot,
} from '../modules/api';
import { fetchCurrencyToInr, fetchEsopValuations, fetchStockQuote } from '../modules/api/esop';
import { totalNetWorth, sipStatus, fiProgress, floatIndicator, portfolioComposition, attributeNetWorthChange, esopConcentration } from '../modules/dashboard/kpis';
import { calculateAllocationDrift } from '../modules/calculators/portfolio-rebalancing';
import { analyzeLiquidity, analyzeCrashProtocol, analyzeAllocationDrift, portfolioSafetyReport } from '../modules/financial-safety/safety-engine';
import { calculateFIAge, calculateCoastFire } from '../modules/calculators/scenario-modeler';
import { projectDefaultRetirement, projectRetirement, retirementAssetsFromValues, summarizeRetirementCorpus } from '../modules/retirement/retirement-engine';
import { renderCashflowSummary } from '../modules/plan/cashflow-summary';
import { renderExpenseTracker } from '../modules/trackers/expense-tracker';
import { checkWatchdogRules } from '../modules/watchdog/fund-manager-alerts';
import { createModal, closeModal } from '../modules/ui/Modal';
import { showToast } from '../modules/ui/Toast';
import { marketRefreshStatusStore } from './stores';
import type { FireOSState } from '../types/state';

export {
  totalNetWorth,
  sipStatus,
  fiProgress,
  floatIndicator,
  portfolioComposition,
  attributeNetWorthChange,
  esopConcentration,
  calculateAllocationDrift,
  calculateFIAge,
  calculateCoastFire,
  projectRetirement,
  projectDefaultRetirement,
  summarizeRetirementCorpus,
  retirementAssetsFromValues,
  checkWatchdogRules,
  analyzeLiquidity,
  analyzeCrashProtocol,
  analyzeAllocationDrift,
  portfolioSafetyReport,
};

export interface FeatureUiPort {
  createModal: typeof createModal;
  closeModal: typeof closeModal;
  showToast: typeof showToast;
}

export interface FeatureCalculationPort {
  totalNetWorth: typeof totalNetWorth;
  sipStatus: typeof sipStatus;
  fiProgress: typeof fiProgress;
  floatIndicator: typeof floatIndicator;
  portfolioComposition: typeof portfolioComposition;
  attributeNetWorthChange: typeof attributeNetWorthChange;
  esopConcentration: typeof esopConcentration;
  calculateAllocationDrift: typeof calculateAllocationDrift;
  calculateFIAge: typeof calculateFIAge;
  calculateCoastFire: typeof calculateCoastFire;
  projectRetirement?: typeof projectRetirement;
  projectDefaultRetirement?: typeof projectDefaultRetirement;
  summarizeRetirementCorpus?: typeof summarizeRetirementCorpus;
  retirementAssetsFromValues?: typeof retirementAssetsFromValues;
  analyzeLiquidity?: typeof analyzeLiquidity;
  analyzeCrashProtocol?: typeof analyzeCrashProtocol;
  analyzeAllocationDrift?: typeof analyzeAllocationDrift;
  portfolioSafetyReport?: typeof portfolioSafetyReport;
}

export interface FeatureWidgetPort {
  renderCashflowSummary: typeof renderCashflowSummary;
  renderExpenseTracker: typeof renderExpenseTracker;
}

export interface FeatureMarketDataPort {
  fetchNifty: typeof fetchNifty;
  fetchStockQuote: typeof fetchStockQuote;
  fetchCurrencyToInr: typeof fetchCurrencyToInr;
  fetchEsopValuations: typeof fetchEsopValuations;
  fetchCurrencyRate: typeof fetchCurrencyRate;
  convertCurrency: typeof convertCurrency;
  fetchNiftyHistory: typeof fetchNiftyHistory;
  fetchNAVHistory: typeof fetchNAVHistory;
  fetchGoldSpot: typeof fetchGoldSpot;
  refreshPortfolioNAVs: (state: FireOSState) => Promise<void>;
}

export interface FeaturePorts {
  ui: FeatureUiPort;
  calculations: FeatureCalculationPort;
  widgets: FeatureWidgetPort;
  marketData: FeatureMarketDataPort;
}

const navRefreshes = new WeakMap<FireOSState, Promise<void>>();

export function refreshPortfolioNAVs(state: FireOSState): Promise<void> {
  const activeRefresh = navRefreshes.get(state);
  if (activeRefresh) return activeRefresh;

  marketRefreshStatusStore.set('refreshing');
  const refresh = refreshPortfolioNAVsNow(state)
    .then((fetched) => {
      // Nothing to fetch (e.g. empty portfolio): don't claim "up to date".
      marketRefreshStatusStore.set(fetched > 0 ? 'success' : 'idle');
    })
    .catch((error: unknown) => {
      marketRefreshStatusStore.set('error');
      throw error;
    })
    .finally(() => navRefreshes.delete(state));
  navRefreshes.set(state, refresh);
  return refresh;
}

async function refreshPortfolioNAVsNow(state: FireOSState): Promise<number> {
  const fundsToFetch = [
    ...Object.entries(state.sip).map(([key, fund]) => ({ key: `SIP ${key}`, fund })),
    ...Object.entries(state.mf).map(([key, fund]) => ({ key: `MF ${key}`, fund })),
  ].filter(({ fund }) => fund.units && fund.units > 0);
  let fetched = 0;

  for (const { key, fund } of fundsToFetch) {
    const schemeCode = fund.schemeCode;
    if (schemeCode) {
      try {
        await fetchNAV(schemeCode);
        const navCache = getNAVCacheMap();
        if (navCache[schemeCode]) {
          state.nav[schemeCode] = navCache[schemeCode];
          fetched++;
        }
      } catch (error) {
        console.warn(`[MarketData] Failed to fetch NAV for ${key}:`, error);
      }
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }

  return fetched;
}

export function createFeaturePorts(): FeaturePorts {
  return {
    ui: { createModal, closeModal, showToast },
    calculations: {
      totalNetWorth,
      sipStatus,
      fiProgress,
      floatIndicator,
      portfolioComposition,
      attributeNetWorthChange,
      esopConcentration,
      calculateAllocationDrift,
      calculateFIAge,
      calculateCoastFire,
      projectRetirement,
      projectDefaultRetirement,
      summarizeRetirementCorpus,
      retirementAssetsFromValues,
      analyzeLiquidity,
      analyzeCrashProtocol,
      analyzeAllocationDrift,
      portfolioSafetyReport,
    },
    widgets: {
      renderCashflowSummary,
      renderExpenseTracker,
    },
    marketData: {
      fetchNifty,
      fetchStockQuote,
      fetchCurrencyToInr,
      fetchEsopValuations,
      fetchCurrencyRate,
      convertCurrency,
      fetchNiftyHistory,
      fetchNAVHistory,
      fetchGoldSpot,
      refreshPortfolioNAVs,
    },
  };
}
