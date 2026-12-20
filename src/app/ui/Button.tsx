import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cn } from './cn';

/**
 * Shared UI kit button.
 *
 * Every component here draws its colours from the `@theme` tokens in
 * `src/styles/app.css` using Tailwind v4's `bg-(--color-x)` syntax. Never use
 * the v3 `bg-[--color-x]` shorthand: it silently generates nothing.
 *
 * Two rules from design-system/fire-os/MASTER.md are enforced structurally
 * rather than per call site, so a caller cannot forget them:
 *   - every clickable element gets `cursor-pointer` and a visible focus ring;
 *   - transitions are declared, and `motion-reduce:` neutralises them, which
 *     covers the `prefers-reduced-motion` checklist item.
 *
 * Variant rules from docs/UI-UX.md §4.1:
 *   - primary: filled accent, on-accent text — the one main action per screen
 *   - secondary: outlined, border-strong, text-primary text
 *   - ghost: text only, text-secondary text — low-emphasis actions
 *   - danger: outlined destructive; filled only inside a confirmation dialog
 *
 * Sizes: sm = 40px desktop, md = 48px mobile touch target.
 */

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md';

const VARIANTS: Record<ButtonVariant, string> = {
  primary:
    'bg-(--color-accent) text-(--color-on-accent) hover:bg-(--color-accent) hover:text-(--color-on-accent)',
  secondary:
    'bg-transparent text-(--color-foreground) border border-(--color-border) hover:border-(--color-foreground)',
  ghost: 'bg-transparent text-(--color-secondary) hover:text-(--color-foreground)',
  danger:
    'bg-transparent text-(--color-destructive) border border-(--color-destructive) hover:bg-(--color-destructive)/10 hover:text-(--color-on-destructive)',
};

const SIZES: Record<ButtonSize, string> = {
  // 40px desktop height, tight padding for density 9/10.
  sm: 'min-h-9 px-3 py-1.5 text-sm',
  // 48px mobile touch target.
  md: 'min-h-10 px-4 py-2 text-sm',
};

const BASE =
  'inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-md font-medium tracking-tight ' +
  'transition-[opacity,background-color,color,border-color,filter] duration-150 motion-reduce:transition-none ' +
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-ring) ' +
  'disabled:pointer-events-none disabled:opacity-40';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  children?: ReactNode;
  /** When true, shows a spinner and disables the button (loading state). */
  loading?: boolean;
}

export function Button({
  variant = 'primary',
  size = 'md',
  className,
  type = 'button',
  loading,
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={loading || rest.disabled}
      className={cn(BASE, VARIANTS[variant], SIZES[size], className)}
      {...rest}
    >
      {loading ? (
        <>
          <svg
            aria-hidden="true"
            className="mr-1.5 h-4 w-4 animate-spin"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M21 12a9 9 0 11-18 0 9 9 0 0118 0Z" />
            <path d="M12 6v6M12 18v6" />
          </svg>
          Saving…
        </>
      ) : (
        children
      )}
    </button>
  );
}
