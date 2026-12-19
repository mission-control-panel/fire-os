import {
  loadData,
  persistPortfolioState,
} from './lib/storage';
import { CONFIG } from './lib/config';
import { getOptionalAuth } from './lib/firebase';
import { AuthCoordinator } from './lib/authCoordinator';
import { AuthSessionController } from './app/auth-session-controller';
import { setupTabNavigation } from './app/tab-navigation';
import { setupOfflineNotification } from './app/offline-notification';
import { setupTheme } from './app/theme';
import { createDailyTaskRunner } from './app/daily-tasks';
import { configurePortfolioStorageScope } from './lib/storage';
import { initFirestore, loadPortfolio, onPortfolioChange, savePortfolio } from './modules/api/firestore';

// Import types
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/app';
import { createBootstrap } from './app/bootstrap';
import type { AppBootstrapResult } from './app/bootstrap';
import { applyPersistedState, initializeState } from './types/state';
import { appState } from './lib/appState';
import { createFeatureContext } from './core/feature-context';
import { FeatureRegistry } from './app/feature-registry';
import { PortfolioSession } from './app/portfolio-session';

// Import auth module
import { renderAuthScreen, hideAuthScreen, showAuthScreen, initAuthModule } from './modules/auth';

// Import UI module
import { initUIModule } from './modules/ui';

// Profile module migrated to React route (src/app/routes/profile.tsx)

// Import API module
import { initAPIModule } from './modules/api';

// Import Nifty monitoring
import { monitorNiftyLevel } from './modules/api/nifty-monitor';

// Static imports for tab modules and other deferred modules to prevent dynamic import warnings
import { fetchSIPNAVs, updateCrashAlert } from './modules/dashboard';
import { initCalculatorsModule, renderCalculators } from './modules/calculators';
// Insurance/Plan/ESOP modules migrated to React routes; their legacy
// implementations are no longer mounted (see registry entries below).
import { initAssistantModule, renderAssistant } from './modules/assistant';
import { executeMonthlyWithdrawal } from './modules/calculators/swp-scheduler';
import { fetchNAV } from './modules/api';



// Import error handling
import { setupErrorHandling, handleError } from './lib/error-handler';
import { showToast } from './modules/ui';

// Import styles
import './styles/global.css';
import './styles/layout.css';
import './styles/tokens.css';
// Imported last so the OKLCH theme outranks the legacy tokens.css above.
import './styles/tokens-oklch.css';

// Global state object - properly typed
// Firebase configuration
const firebaseConfig = CONFIG.firebaseConfig;

// Firebase is optional: an absent or partial `VITE_FIREBASE_*` configuration is a
// supported guest-only mode (see docs/README.md). Resolving auth through
// `getOptionalAuth` keeps a missing config from aborting module evaluation, which
// would leave the app unrendered.
export const auth = getOptionalAuth(firebaseConfig);
const authCoordinator = new AuthCoordinator(auth);

const featureContext = createFeatureContext(appState);
const featureRegistry = new FeatureRegistry(featureContext);
const portfolioSession = new PortfolioSession({ resetState: resetLiveAppState });
const checkDailyTasks = createDailyTaskRunner({
  persist: persistPortfolioState,
  notify: showToast,
  executeMonthlyWithdrawal,
});
const sessionController = new AuthSessionController({
  authCoordinator,
  portfolioSession,
  state: appState,
  context: featureContext,
  firebaseConfig,
  loadData,
  configureStorageScope: configurePortfolioStorageScope,
  initFirestore,
  loadPortfolio,
  onPortfolioChange,
  savePortfolio,
  hideAuthScreen,
  showAuthScreen,
  renderProfile: () => {},
  fetchSIPNAVs: async () => fetchSIPNAVs(),
  checkDailyTasks,
  monitorNiftyLevel,
  updateCrashAlert,
});
const initializedFeatures = new Set<string>();

// Profile migrated to React route (src/app/routes/profile.tsx)
featureRegistry.register({
  id: 'profile',
  label: 'Profile',
  // Migrated: React owns the route content; registry entry keeps the id resolving
  // for e2e tests that assert on `#profile` container.
  mount() {},
});
featureRegistry.register({
  id: 'dashboard',
  label: 'Dashboard',
  // Migrated: React owns the route content and its `#dashboard` section, so the
  // registry entry only keeps `resolveTabTarget` resolving the id.
  mount() {},
});
featureRegistry.register({
  id: 'calculators',
  label: 'Planning Tools',
  mount(container, context) {
    if (!initializedFeatures.has('calculators')) {
      initCalculatorsModule(container.id, context);
      initializedFeatures.add('calculators');
      return;
    }
    renderCalculators(container, context);
  },
});
featureRegistry.register({
  id: 'insurance',
  label: 'Insurance',
  // Migrated: React owns the route content; empty mount prevents the legacy
  // activator from wiping the React section's DOM.
  mount() {},
});
featureRegistry.register({
  id: 'plan',
  label: 'Plan',
  mount() {},
});
featureRegistry.register({
  id: 'esop',
  label: 'ESOP Tools',
  mount() {},
});

featureRegistry.register({
  id: 'assistant',
  label: 'Assistant',
  mount(container, context) {
    if (!initializedFeatures.has('assistant')) {
      return initAssistantModule(container, context).then(() => {
        initializedFeatures.add('assistant');
      });
    }
    renderAssistant(context);
  },
});

function resetLiveAppState(): void {
  Object.assign(appState, initializeState());
  delete appState.niftyData;
}

/**
 * Production wiring for the bootstrap seam. Resolves once `sessionController.start()`
 * has run and a session kind is known; React mounts only after that.
 *
 * The React tree itself arrives in Task 6. Until `#app-root` exists in index.html
 * this is a no-op and the legacy compat bridge keeps owning tab rendering.
 */
export function bootstrapApp(): Promise<AppBootstrapResult> {
  return createBootstrap({
    startAuthSession: () => {
      // `sessionController.start()` already ran above in initApp. The seam owns the
      // ordering guarantee; re-starting here would double-register auth listeners.
    },
    createReactMount: (container) => {
      createRoot(container).render(createElement(App));
    },
    resolveMode: () => (sessionController.isGuestSessionActive ? 'guest' : 'authenticated'),
    waitForSession: () => sessionController.whenReady(),
  })();
}


// Initialize app on startup
function initApp() {
  try {
    setupErrorHandling();
    const cachedState = loadData();
    if (cachedState) applyPersistedState(appState, cachedState);
    initAPIModule(appState);
    renderApp();

    // Initialize UI module with error handling
    try {
      initUIModule();
    } catch (e) {
      console.error('Failed to initialize UI module:', e);
      handleError(e, 'UI module initialization failed');
    }

    sessionController.start();
    setupTabNavigation(featureRegistry, sessionController);
    setupBackgroundNAVRefresh();
    setupOfflineNotification();
    setupTheme();
    void bootstrapApp().then((result) => {
      const appRoot = document.getElementById('app-root');
      if (appRoot) result.mountReact(appRoot);
    });
  } catch (e) {
    console.error('Fatal error during app initialization:', e);
    handleError(e, 'App initialization failed - please reload the page');
    const app = document.getElementById('app');
    if (app) {
      app.innerHTML = '<div style="padding: 20px; color: #d32f2f; font-weight: bold;">Failed to initialize app. Please reload the page.</div>';
    }
  }
}

// Render main app container
function renderApp() {
  const app = document.getElementById('app');
  if (!app) return;

  app.innerHTML = `
    <nav class="nav" id="legacy-nav" hidden>
      <div class="nav-brand">FIRE OS</div>
      <button id="hamburger-btn" class="hamburger-btn" aria-label="Toggle Menu">☰</button>
      <div class="nav-tabs">
        <a class="nav-tab active" href="/profile" data-tab="profile">Profile</a>
        <a class="nav-tab" href="/dashboard" data-tab="dashboard">Dashboard</a>
        <a class="nav-tab" href="/calculators" data-tab="calculators">Planning Tools</a>
        <a class="nav-tab" href="/insurance" data-tab="insurance">Insurance</a>
        <a class="nav-tab" href="/plan" data-tab="plan">Plan</a>
        <a class="nav-tab" href="/esop" data-tab="esop">ESOP Tools</a>
        <a class="nav-tab" href="/assistant" data-tab="assistant">Assistant</a>
      </div>
      <div style="display: flex; gap: 1rem; align-items: center;">
      </div>
    </nav>

    <div id="auth-screen"></div>

    <!-- React owns migrated routes such as Dashboard, Profile, Goals. The remaining
         legacy modules still need stable containers while the migration bridge
         activates them inside the React shell. Keep migrated ids out of this
         collection so React and the legacy DOM never duplicate an id. -->
    <div id="legacy-tabs" class="tabs-container">
      <div id="calculators" class="tab"></div>
      <div id="assistant" class="tab"></div>
    </div>
  `;

// Initialize and render auth screen
  initAuthModule('auth-screen');
  renderAuthScreen();
}

// Start app
document.addEventListener('DOMContentLoaded', initApp);

// Background NAV Auto-Refresh (Runs periodically)
function setupBackgroundNAVRefresh() {
  let refreshInProgress = false;
  setInterval(async () => {
    if (refreshInProgress || !navigator.onLine || document.visibilityState === 'hidden') return;
    refreshInProgress = true;
    console.debug('[API] Background auto-refreshing NAVs...');
    const uid = appState.currentUser?.uid ?? null;
    try {
      const sipsToFetch = Object.entries(appState.sip).filter(([, fund]) => fund.units && fund.units > 0);
      if (sipsToFetch.length === 0) return;

      // Parallel fetch to reduce wall-clock latency
      type NavUpdate = { schemeCode: string; newNav: number };
      const updates: NavUpdate[] = [];
      await Promise.all(
        sipsToFetch.map(async ([, fund]) => {
          if ((appState.currentUser?.uid ?? null) !== uid) return;
          const schemeCode = fund.schemeCode;
          if (!schemeCode) return;
          try {
            const oldNav = appState.nav[schemeCode]?.nav;
            const newNav = await fetchNAV(schemeCode);
            if ((appState.currentUser?.uid ?? null) !== uid) return;
            if (newNav !== oldNav && newNav !== null) {
              updates.push({ schemeCode, newNav });
            }
          } catch (e) {
            console.warn(`[Background Refresh] Failed for scheme ${schemeCode}:`, e);
          }
        })
      );

      // Apply results sequentially to maintain state consistency
      let updated = false;
      for (const update of updates) {
        if ((appState.currentUser?.uid ?? null) !== uid) return;
        appState.nav[update.schemeCode] = {
          schemeCode: update.schemeCode,
          nav: update.newNav,
          timestamp: new Date().toISOString(),
          ttl: CONFIG.cacheTtl.nav,
        };
        updated = true;
      }

      if (updated && (appState.currentUser?.uid ?? null) === uid) {
        persistPortfolioState(appState);
      }
    } finally {
      refreshInProgress = false;
    }
  }, CONFIG.cacheTtl.nav); // run at NAV cache TTL interval
}
