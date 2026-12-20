import type { ReactNode } from 'react';
import { cn } from './cn';

/**
 * List item per docs/UI-UX.md §4.9:
 *   - Row height at least 56px on mobile
 *   - Name on the first line, value on the right, one supporting line below
 *   - Swipe actions available but also reachable through a "more" button
 *   - Border-separated, last item has no border
 */

export interface ListItemProps {
  children?: ReactNode;
  className?: string;
  /** When true, removes the bottom border (use on the last item). */
  noBorder?: boolean;
  /** When true, shows a pointer cursor and hover surface (interactive row). */
  interactive?: boolean;
}

export function ListItem({
  children,
  className,
  noBorder = false,
  interactive = false,
}: ListItemProps) {
  return (
    <div
      className={cn(
        'flex items-start gap-3 border-b border-(--color-border) py-3 last:border-b-0',
        'transition-colors duration-150 motion-reduce:transition-none',
        noBorder ? 'border-b-0' : '',
        interactive
          ? 'cursor-pointer hover:bg-(--color-muted) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-ring)'
          : '',
        className,
      )}
    >
      {children}
    </div>
  );
}

export interface ListItemLeadProps {
  children?: ReactNode;
  className?: string;
}

export function ListItemLead({ children, className }: ListItemLeadProps) {
  return (
    <div className={cn('flex-1 min-w-0', className)}>{children}</div>
  );
}

export interface ListItemValueProps {
  children?: ReactNode;
  className?: string;
}

export function ListItemValue({ children, className }: ListItemValueProps) {
  return (
    <div className={cn('shrink-0 text-right tabular-nums', className)}>{children}</div>
  );
}

export interface ListItemMetaProps {
  children?: ReactNode;
  className?: string;
}

export function ListItemMeta({ children, className }: ListItemMetaProps) {
  return (
    <div className={cn('text-xs text-(--color-muted-foreground)', className)}>{children}</div>
  );
}
