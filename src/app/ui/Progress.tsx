import type { ReactNode } from 'react';
import { cn } from './cn';

/**
 * Progress bar per docs/UI-UX.md §4.8:
 *   - Label with percentage and "Based on X of Y items" wording
 *   - Track with filled portion
 *   - Accessible via role="progressbar" with aria-valuenow/min/max
 */

export interface ProgressProps {
  value: number; // 0-100
  label: string;
  detail?: ReactNode;
  className?: string;
}

export function Progress({ value, label, detail, className }: ProgressProps) {
  const clamped = Math.max(0, Math.min(100, value));
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <div className="flex justify-between text-sm">
        <span className="font-medium text-(--color-foreground)">{label}</span>
        <span className="text-(--color-muted-foreground)">{clamped.toFixed(0)}%</span>
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuenow={clamped}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-2 w-full overflow-hidden rounded-full bg-(--color-muted)"
      >
        <div className="h-full rounded-full bg-(--color-accent)" style={{ width: `${clamped}%` }} />
      </div>
      {detail ? <span className="text-xs text-(--color-muted-foreground)">{detail}</span> : null}
    </div>
  );
}
