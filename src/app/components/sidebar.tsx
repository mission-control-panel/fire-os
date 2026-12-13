import { Link, NavLink, useLocation } from 'react-router-dom';
import {
  CalculatorIcon,
  ChartLineIcon,
  FlagIcon,
  HouseIcon,
  ShieldIcon,
  SparkleIcon,
  TargetIcon,
  WalletIcon,
  BriefcaseIcon,
} from '@phosphor-icons/react';
import type { ComponentType } from 'react';
import { ROUTE_META } from '../routes/route-meta';

/** Visible label for a route: the part of the title before the em dash. */
function labelFor(title: string): string {
  return title.split('—')[0].trim();
}

/** Decorative route glyphs. Accessible names stay the text labels alone. */
const ROUTE_ICONS: Record<string, ComponentType<{ size?: number; 'aria-hidden'?: boolean }>> = {
  profile: HouseIcon,
  dashboard: ChartLineIcon,
  portfolio: WalletIcon,
  calculators: CalculatorIcon,
  insurance: ShieldIcon,
  plan: FlagIcon,
  goals: TargetIcon,
  esop: BriefcaseIcon,
  assistant: SparkleIcon,
};

/**
 * Primary navigation.
 *
 * Route links expose `aria-current="page"` for the active route. Profile uses a
 * computed Link because `/profile` is an alias for `/`; the remaining routes use
 * exact-match NavLinks. Accessible names are exactly Profile, Dashboard,
 * Calculators, Insurance, Plan, Goals, ESOP and Assistant.
 */
export function Sidebar({ navId, onNavigate }: { navId?: string; onNavigate?: () => void }) {
  const location = useLocation();
  const profileActive = location.pathname === '/' || location.pathname === '/profile';

  const linkClass = (active: boolean) =>
    [
      'relative flex items-center gap-2.5 rounded-md px-3 py-[7px] text-sm font-medium no-underline transition-colors duration-150 motion-reduce:transition-none',
      'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-ring)',
      active
        ? 'font-semibold text-(--color-foreground) before:absolute before:top-1/2 before:-left-3 before:h-4 before:w-[3px] before:-translate-y-1/2 before:rounded-full before:bg-(--color-primary)'
        : 'text-(--color-muted-foreground) hover:bg-(--color-surface-raised) hover:text-(--color-foreground)',
    ].join(' ');

  const renderLabel = (meta: (typeof ROUTE_META)[number]) => {
    const Icon = ROUTE_ICONS[meta.id];
    return (
      <>
        {Icon ? <Icon aria-hidden size={18} /> : null}
        <span>{labelFor(meta.title)}</span>
      </>
    );
  };

  return (
    <nav id={navId} aria-label="Primary" className="flex flex-col gap-0.5 p-4">
      <p className="px-3 pt-1 pb-2 text-[11px] font-semibold tracking-[0.14em] text-(--color-muted-foreground) uppercase">
        Workspace
      </p>
      {ROUTE_META.map((meta) => (
        meta.path === '/' ? (
          <Link
            key={meta.id}
            to={meta.path}
            aria-current={profileActive ? 'page' : undefined}
            onClick={onNavigate}
            className={linkClass(profileActive)}
          >
            {renderLabel(meta)}
          </Link>
        ) : (
          <NavLink
            key={meta.id}
            to={meta.path}
            end
            onClick={onNavigate}
            className={({ isActive }) => linkClass(isActive)}
          >
            {renderLabel(meta)}
          </NavLink>
        )
      ))}
    </nav>
  );
}
