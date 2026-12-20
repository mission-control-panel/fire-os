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
  positive: 'bg-(--color-status-positive)/10 text-(--color-status-positive)',
  warning: 'bg-(--color-status-warning)/10 text-(--color-status-warning)',
  danger: 'bg-(--color-status-danger)/10 text-(--color-status-danger)',
  info: 'bg-(--color-status-info)/10 text-(--color-status-info)',
  neutral: 'bg-(--color-muted) text-(--color-muted-foreground)',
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
        'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium',
        'border-transparent',
        VARIANTS[variant],
        className,
      )}
    >
      {children}
    </span>
  );
}
