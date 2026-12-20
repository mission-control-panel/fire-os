import type { ReactNode } from 'react';
import { cn } from './cn';

/**
 * Metric row per docs/UI-UX.md §4.4:
 *   - Label (label, uppercase, text-muted) above the value (h2, text-primary)
 *   - Context line below the value (body.small, text-secondary)
 *   - Missing data uses EmptyState pattern, never a bare dash or "Unknown"
 */

export interface MetricRowProps {
  label: string;
  value: ReactNode;
  context?: ReactNode;
  className?: string;
}

export function MetricRow({ label, value, context, className }: MetricRowProps) {
  return (
    <div className={cn('flex flex-col gap-0.5', className)}>
      <span className="text-[11px] font-semibold tracking-[0.14em] uppercase text-(--color-muted-foreground)">
        {label}
      </span>
      <span className="text-[20px] leading-none font-bold text-(--color-foreground) tabular-nums">
        {value}
      </span>
      {context ? (
        <span className="text-sm text-(--color-secondary)">{context}</span>
      ) : null}
    </div>
  );
}
