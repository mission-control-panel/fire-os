import { AuthButton } from './auth-button';
import { ThemeToggle } from './theme-toggle';

/**
 * App header: brand, auth control and theme toggle.
 *
 * The auth control keeps `#logout-btn`; `AuthSessionController` drives its label
 * and visibility. See components/auth-button.tsx.
 */
export function AppHeader() {
  return (
    <header className="sticky top-0 z-40 flex items-center justify-between gap-3 border-b border-(--color-border) bg-(--color-surface)/85 px-4 py-3 backdrop-blur-md lg:px-6">
      <span className="flex items-center gap-2.5">
        <span
          aria-hidden="true"
          className="grid h-8 w-8 place-items-center rounded-lg bg-(--color-primary) text-sm font-bold text-(--color-on-primary) shadow-sm"
        >
          F
        </span>
        <span className="flex flex-col leading-tight">
          <span className="text-base font-bold tracking-tight">FIRE OS</span>
          <span className="hidden text-[11px] font-medium tracking-wide text-(--color-muted-foreground) uppercase sm:block">
            Financial independence
          </span>
        </span>
      </span>
      <div className="flex items-center gap-2 sm:gap-3">
        <AuthButton />
        <ThemeToggle />
      </div>
    </header>
  );
}
