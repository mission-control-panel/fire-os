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
      </div>
    </header>
  );
}
