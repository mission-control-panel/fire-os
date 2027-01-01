/**
 * Data-trust panel and crash-alert banner.
 *
 * The status labels are driven by the reactive stores (`useStore`), so they
 * update live without the legacy imperative repaint. The stale-source list and
 * completeness come from state; the retry calls the shared `refreshStaleData`.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert, Button } from '../../ui';
import { useStore } from '../../hooks/use-store';
import {
  activeScopeStore,
  authAuthenticatedStore,
  crashAlertStore,
  marketRefreshStatusStore,
  syncStatusStore,
  type ActiveScopeStatus,
  type MarketRefreshStatus,
} from '../../../core/stores';
import { totalNetWorth } from '../../../modules/dashboard/kpis';
import { refreshStaleData, staleSourceLabels } from '../../../modules/dashboard';
import { formatCurrency } from '../../../lib/formatters';
import { profileCompletenessPercent } from '../../../lib/completeness';
import type { SyncStatus } from '../../../types/firebase';
import type { FireOSState } from '../../../types/state';

const SYNC_STATUS_LABELS: Record<SyncStatus, string> = {
  idle: 'Synced',
  pending: 'Pending changes',
  syncing: 'Syncing',
  offline: 'Offline',
  error: 'Sync error',
  conflict: 'Sync conflict',
};

const MARKET_REFRESH_LABELS: Record<MarketRefreshStatus, string> = {
  idle: 'Not refreshed yet',
  refreshing: 'Refreshing',
  success: 'Up to date',
  error: 'Refresh failed',
};

const SCOPE_LABELS: Record<ActiveScopeStatus, string> = {
  local: 'Local-only mode',
  cloud: 'Cloud sync enabled',
};

/** Sync label is scope-aware: in local-only mode nothing reaches the cloud, so
 * an idle coordinator must not read as "Synced". */
function syncStatusLabel(status: SyncStatus, scope: ActiveScopeStatus): string {
  if (scope === 'local' && status === 'idle') return 'Local-only (not cloud synced)';
  return SYNC_STATUS_LABELS[status];
}

/** Severity banner shown at the top of the dashboard when the monitor fires. */
export function CrashAlertBanner() {
  const alert = useStore(crashAlertStore);
  if (!alert) return null;
  return (
    <Alert type="error" title={`Nifty crashed ${alert.crashPercentage}%`}>
      Deploy {formatCurrency(alert.deployAmount || 0, 0)} (Crash Protocol)
    </Alert>
  );
}

function TrustSummary({
  staleCount,
  completeness,
  market,
  valuationNeedsAttention,
  sync,
  scope,
}: {
  staleCount: number;
  completeness: number;
  market: MarketRefreshStatus;
  valuationNeedsAttention: boolean;
  sync: SyncStatus;
  scope: ActiveScopeStatus;
}) {
  const syncNeedsAttention = scope === 'cloud' && sync !== 'idle';
  const summary = staleCount > 0
    ? {
        title: 'Refresh needed',
        detail: 'Some valuations are stale, so totals may change after refresh.',
        className: 'border-(--color-warning) bg-(--color-surface-raised)',
      }
    : valuationNeedsAttention
      ? {
          title: 'Valuation coverage incomplete',
          detail: 'Some holdings have missing or zero valuations, so totals may be understated.',
          className: 'border-(--color-warning) bg-(--color-surface-raised)',
        }
    : market === 'error'
      ? {
          title: 'Market refresh failed',
          detail: 'A market refresh failed; review valuation coverage before relying on totals.',
          className: 'border-(--color-warning) bg-(--color-surface-raised)',
        }
      : syncNeedsAttention
        ? {
            title: 'Sync needs attention',
            detail: sync === 'offline' ? 'Cloud sync is offline; local changes remain on this device.' : `Cloud sync status: ${SYNC_STATUS_LABELS[sync]}.`,
            className: 'border-(--color-warning) bg-(--color-surface-raised)',
          }
      : completeness < 100
        ? {
            title: 'Complete your profile',
            detail: 'Add the missing assumptions and holdings to improve dashboard estimates.',
            className: 'border-(--color-border) bg-(--color-surface-raised)',
          }
        : {
            title: 'Data is ready to review',
            detail: 'The dashboard is using the current saved portfolio inputs.',
            className: 'border-(--color-accent) bg-(--color-surface-raised)',
          };

  const variant = summary.className.includes('border-(--color-destructive)')
    ? 'error'
    : summary.className.includes('border-(--color-warning)')
      ? 'warning'
      : summary.className.includes('border-(--color-accent)')
        ? 'info'
        : 'neutral';

  return (
    <Alert
      id="data-trust-summary"
      type={variant}
      title={summary.title}
      description={summary.detail}
    >
      {completeness < 100 ? (
        <Link
          id="data-trust-profile-link"
          to="/profile"
          className="text-sm font-semibold text-(--color-primary) underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-ring)"
        >
          Open Profile
        </Link>
      ) : null}
    </Alert>
  );
}

/** Zero NAVs only reduce trust when a fund has units that need pricing. */
export function hasUncertainFundValuation(
  state: FireOSState,
  valuation: ReturnType<typeof totalNetWorth>['valuation'],
): boolean {
  const hasZeroValuation = [...Object.values(state.sip || {}), ...Object.values(state.mf || {})].some(
    (fund) => fund.units > 0 && Boolean(fund.schemeCode) && state.nav[fund.schemeCode ?? '']?.nav === 0,
  );
  return valuation.hasUnknownValues || hasZeroValuation;
}

export function DataTrustPanel({ state }: { state: FireOSState }) {
  const sync = useStore(syncStatusStore);
  const market = useStore(marketRefreshStatusStore);
  const scope = useStore(activeScopeStore);
  const authenticated = useStore(authAuthenticatedStore);
  const [refreshing, setRefreshing] = useState(false);
  const staleLabels = staleSourceLabels(state);
  const staleCount = staleLabels.length;
  const completeness = profileCompletenessPercent(state);
  const valuation = totalNetWorth(state).valuation;
  const valuationNeedsAttention = hasUncertainFundValuation(state, valuation);
  const savedLabel = state._lastSavedAt ? `Last saved ${new Date(state._lastSavedAt).toLocaleString()}` : 'Not saved yet';
  const valuationRefreshNeeded = staleCount > 0 || valuationNeedsAttention;
  const scopeLabel = scope === 'local' && authenticated ? 'Signed in (local fallback)' : SCOPE_LABELS[scope];
  const onRefresh = () => { setRefreshing(true); void refreshStaleData().finally(() => setRefreshing(false)); };
  return (
    <section aria-label="Data quality and sync status" className="flex flex-col gap-2">
      <TrustSummary staleCount={staleCount} completeness={completeness} market={market} valuationNeedsAttention={valuationNeedsAttention} sync={sync} scope={scope} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-(--color-muted-foreground)">
        <span><strong id="scope-mode-label" className="font-semibold text-(--color-foreground)">{scopeLabel}</strong> • {savedLabel}</span>
        <span id="sync-status-value">{syncStatusLabel(sync, scope)}</span>
        <span id="market-refresh-value">{MARKET_REFRESH_LABELS[market]}</span>
        <span>{completeness}% complete</span>
        <span id="cas-freshness-value">
          {state.casImports?.[0]
            ? `CAS as on ${state.casImports[0].asOnDate} (${state.casImports[0].kind})`
            : 'CAS not refreshed yet'}
        </span>
        {valuationRefreshNeeded ? <Button id="data-trust-refresh-btn" size="sm" variant="secondary" onClick={onRefresh} disabled={refreshing}>{refreshing ? 'Refreshing…' : 'Refresh now'}</Button> : null}
      </div>
    </section>
  );
}
