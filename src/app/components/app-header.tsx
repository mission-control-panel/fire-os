import { useLocation } from 'react-router-dom';
import { AuthButton } from './auth-button';
import { ThemeToggle } from './theme-toggle';
import { activeScopeStore, authAuthenticatedStore, syncStatusStore } from '../../core/stores';
import { useStore } from '../hooks/use-store';
import { metaForPath } from '../routes/route-meta';

function GuestNotice() {
  const scope = useStore(activeScopeStore);
  const authenticated = useStore(authAuthenticatedStore);
  const syncStatus = useStore(syncStatusStore);
  if (scope === 'cloud') return null;
  if (authenticated) {
    const label = syncStatus === 'error' ? 'Signed in · sync unavailable' : 'Signed in · syncing';
    return (
      <span
        role="status"
        aria-label={label}
        className="hidden shrink-0 text-xs font-medium whitespace-nowrap text-(--status-warn-text) sm:inline"
      >
        {label}
      </span>
    );
  }
  return (
    <span
      role="status"
      aria-label="Guest mode — changes saved in this browser only"
      className="hidden shrink-0 text-xs font-medium whitespace-nowrap text-(--status-warn-text) sm:inline"
    >
      Guest mode
    </span>
  );
}

/**
 * App header: compact 3-zone top bar (brand · active view · account & theme).
 */
export function AppHeader() {
  const location = useLocation();
  const routeTitle = metaForPath(location.pathname).title.split('—')[0].trim();

  return (
    <header className="sticky top-0 z-40 grid h-14 grid-cols-[auto_1fr_auto] items-center gap-4 border-b border-(--color-border) bg-(--color-background)/90 px-4 backdrop-blur-md lg:px-6">
      <div className="flex shrink-0 items-center gap-2.5 whitespace-nowrap">
        <span
          aria-hidden="true"
          className="grid h-7 w-7 place-items-center rounded-md bg-(--color-primary) font-(--font-display) text-[13px] font-bold text-(--color-on-primary)"
        >
          F
        </span>
        <span className="font-(--font-display) text-[15px] font-bold tracking-tight whitespace-nowrap text-(--color-foreground)">
          FIRE OS
        </span>
      </div>

      <div className="hidden min-w-0 items-center justify-center sm:flex">
        <span className="truncate font-(--font-display) text-sm font-medium text-(--color-muted-foreground)">
          {routeTitle}
        </span>
      </div>
      <div className="sm:hidden" aria-hidden="true" />

      <div className="flex shrink-0 items-center gap-2.5 whitespace-nowrap sm:gap-3">
        <GuestNotice />
        <AuthButton />
        <ThemeToggle />
      </div>
    </header>
  );
}
