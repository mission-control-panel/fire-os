import type { ReactNode, ComponentType } from 'react';
import {
  CheckCircleIcon,
  InfoIcon,
  WarningCircleIcon,
  WarningIcon,
} from '@phosphor-icons/react';
import { cn } from './cn';

export type AlertType = 'success' | 'warning' | 'error' | 'info' | 'neutral';

const TYPE_STYLES: Record<
  AlertType,
  { surface: string; icon: ComponentType<{ size?: number; className?: string; 'aria-hidden'?: boolean }>; text: string }
> = {
  success: {
    surface: 'border-(--color-status-positive)/30 bg-(--color-status-positive)/8',
    icon: CheckCircleIcon,
    text: 'text-(--color-status-positive)',
  },
  warning: {
    surface: 'border-(--color-status-warning)/30 bg-(--color-status-warning)/8',
    icon: WarningIcon,
    text: 'text-(--color-status-warning)',
  },
  error: {
    surface: 'border-(--color-status-danger)/30 bg-(--color-status-danger)/8',
    icon: WarningCircleIcon,
    text: 'text-(--color-status-danger)',
  },
  info: {
    surface: 'border-(--color-status-info)/30 bg-(--color-status-info)/8',
    icon: InfoIcon,
    text: 'text-(--color-status-info)',
  },
  neutral: {
    surface: 'border-(--color-border) bg-(--color-surface-raised)',
    icon: InfoIcon,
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
  const { surface, icon: Icon, text } = TYPE_STYLES[type];
  const role = roleProp ?? (type === 'error' ? 'alert' : 'status');
  const titleId = id ? `${id}-title` : undefined;
  const descId = id ? `${id}-desc` : undefined;
  return (
    <div
      id={id}
      role={role}
      aria-labelledby={titleId}
      aria-describedby={descId}
      className={cn('flex items-start gap-2.5 rounded-lg border px-3.5 py-3 text-sm', surface, className)}
    >
      <Icon aria-hidden size={16} className={cn('mt-0.5 shrink-0', text)} />
      <div className="min-w-0 flex-1 space-y-1">
        {title ? (
          <p id={titleId} className={cn('text-sm font-medium', text)}>
            {title}
          </p>
        ) : null}
        {description ? (
          <p id={descId} className="text-sm text-(--color-muted-foreground)">
            {description}
          </p>
        ) : null}
        {children ? <div className="text-(--color-foreground)">{children}</div> : null}
      </div>
    </div>
  );
}
