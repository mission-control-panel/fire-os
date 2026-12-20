import type { ReactNode } from 'react';
import { cn } from './cn';

/**
 * Inline alert per docs/UI-UX.md §4.7:
 *   - Same surface and border as cards, with a coloured left edge
 *   - Status colour always paired with an icon and text — colour never the only signal
 *   - One error style per screen; never stack inline message, toast, and banner
 */

export type AlertType = 'success' | 'warning' | 'error' | 'info' | 'neutral';

const TYPE_STYLES: Record<AlertType, { border: string; icon: string; text: string }> = {
  success: {
    border: 'border-l-4 border-(--color-status-positive)',
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>',
    text: 'text-(--color-status-positive)',
  },
  warning: {
    border: 'border-l-4 border-(--color-status-warning)',
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v4"/><path d="M12 8h.01"/></svg>',
    text: 'text-(--color-status-warning)',
  },
  error: {
    border: 'border-l-4 border-(--color-status-danger)',
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M18 6 6 18"/><path d="M6 6l12 12"/></svg>',
    text: 'text-(--color-status-danger)',
  },
  info: {
    border: 'border-l-4 border-(--color-status-info)',
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>',
    text: 'text-(--color-status-info)',
  },
  neutral: {
    border: 'border-l-4 border-(--color-border)',
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/></svg>',
    text: 'text-(--color-muted-foreground)',
  },
};

export interface AlertProps {
  id?: string;
  type?: AlertType;
  title?: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  className?: string;
  /** ARIA role. Defaults to "alert" for errors, "status" otherwise. */
  role?: 'alert' | 'status';
}

export function Alert({
  id,
  type = 'info',
  title,
  description,
  children,
  className,
  role: roleProp,
}: AlertProps) {
  const { border, icon, text } = TYPE_STYLES[type];
  const role = roleProp ?? (type === 'error' ? 'alert' : 'status');
  const titleId = id ? `${id}-title` : undefined;
  const descId = id ? `${id}-desc` : undefined;
  return (
    <div
      id={id}
      role={role}
      aria-labelledby={titleId}
      aria-describedby={descId}
      className={cn(
        'flex items-start gap-3 rounded-md border border-(--color-border) bg-(--color-surface) p-3.5',
        border,
        className,
      )}
    >
      <span aria-hidden className="mt-0.5 shrink-0 h-4 w-4">{icon}</span>
      <div className="flex flex-col gap-0.5">
        {title ? (
          <p id={titleId} className={cn('text-sm font-medium', text)}>{title}</p>
        ) : null}
        {description ? (
          <p id={descId} className={cn('text-sm text-(--color-muted-foreground)')}>{description}</p>
        ) : null}
      </div>
      {children ? <div className="mt-2">{children}</div> : null}
    </div>
  );
}
