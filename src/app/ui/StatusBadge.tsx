import type { ReactNode } from 'react';
import { cn } from './cn';

/**
 * Status badge per docs/UI-UX.md §4.7:
 *   - Status colour always paired with text — colour never the only signal
 *   - Pill-shaped (999px radius), 32px height per chips spec
 *   - Used for health status, reminder priority, data freshness, etc.
 */

export type StatusBadgeVariant = 'positive' | 'warning' | 'danger' | 'info' | 'neutral';

const VARIANTS: Record<StatusBadgeVariant, string> = {
  positive:
    'border-(--color-status-positive)/25 bg-(--color-status-positive)/10 text-(--color-status-positive)',
  warning:
    'border-(--color-status-warning)/25 bg-(--color-status-warning)/10 text-(--color-status-warning)',
  danger:
    'border-(--color-status-danger)/25 bg-(--color-status-danger)/10 text-(--color-status-danger)',
  info: 'border-(--color-status-info)/25 bg-(--color-status-info)/10 text-(--color-status-info)',
  neutral: 'border-(--color-border) bg-(--color-muted)/60 text-(--color-muted-foreground)',
};

export interface StatusBadgeProps {
  variant?: StatusBadgeVariant;
  className?: string;
  children?: ReactNode;
}

export function StatusBadge({ variant = 'neutral', className, children }: StatusBadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium whitespace-nowrap',
        VARIANTS[variant],
        className,
      )}
    >
      {children}
    </span>
  );
}
