import type { ReactNode } from 'react';
import { cn } from './cn';

/**
 * Empty state per docs/UI-UX.md §5.1:
 *   1. Reason (one sentence, plain)
 *   2. Benefit or consequence (optional)
 *   3. One primary action
 *   4. Optional secondary link
 *
 * Never renders a bare "Unavailable," "Unknown," "N/A," or "—."
 */

export interface EmptyStateProps {
  children?: ReactNode;
  reason?: ReactNode;
  benefit?: ReactNode;
  action?: ReactNode;
  secondary?: ReactNode;
  className?: string;
}

export function EmptyState({
  children,
  reason: reasonProp,
  benefit,
  action,
  secondary,
  className,
}: EmptyStateProps) {
  const reason = reasonProp ?? children;
  // When a reason is explicitly provided, children is treated as the action
  // button (e.g. goals-wizard). Otherwise children is the reason text itself
  // (e.g. charts.tsx).
  const actionElement = reasonProp ? (action ?? children) : undefined;
  return (
    <div
      className={cn(
        'flex flex-col items-center gap-3 py-8 text-center',
        className,
      )}
    >
      <h2 className="text-sm font-medium text-(--color-foreground)">{reason}</h2>
      {benefit ? (
        <p className="text-sm text-(--color-muted-foreground)">{benefit}</p>
      ) : null}
      <div className="flex flex-col sm:flex-row gap-2 justify-center">
        {actionElement ? <span>{actionElement}</span> : null}
        {secondary ? <span>{secondary}</span> : null}
      </div>
    </div>
  );
}
