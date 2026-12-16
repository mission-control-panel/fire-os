import { AuthButton } from './auth-button';
import { ThemeToggle } from './theme-toggle';
import { activeScopeStore } from '../../core/stores';
import { useStore } from '../hooks/use-store';

/**
 * Understated status pill shown only in guest mode: changes stay in this
 * browser, no cloud sync. Replaces the full-width guest-mode banner.
 */
function GuestPill() {
  const scope = useStore(activeScopeStore);
  if (scope !== 'local') return null;
  return (
    <span
      role="status"
      aria-label="Guest mode — changes saved in this browser only"
      className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium
                 bg-(--status-warn-bg) text-(--status-warn-text)
                 border border-(--color-border)/50"
    >
      <span aria-hidden="true" className="h-3 w-3 rounded-full bg-current opacity-60" />
      Guest
    </span>
  );
}

/**
 * App header: brand, auth control, theme toggle, and session status pill.
 *
 * The auth control keeps `#logout-btn`; `AuthSessionController` drives its label
 * and visibility. See components/auth-button.tsx.
 */
export function AppHeader() {
  return (
    <header className="sticky top-0 z-40 flex items-center justify-between gap-3 border-b border-(--color-border) bg-(--color-background)/85 px-4 py-3 backdrop-blur-md lg:px-8">
      <span className="flex items-baseline gap-2.5">
        <span
          aria-hidden="true"
          className="grid h-7 w-7 translate-y-1 place-items-center rounded-md bg-(--color-primary) text-[13px] font-extrabold text-(--color-on-primary)"
        >
          F
        </span>
        <span className="text-[15px] font-bold tracking-tight">FIRE OS</span>
        <span className="hidden text-xs font-medium text-(--color-muted-foreground) md:block">
          Financial independence, planned.
        </span>
      </span>
      <div className="flex items-center gap-2 sm:gap-3">
        <AuthButton />
        <ThemeToggle />
        <GuestPill />
      </div>
    </header>
  );
}
