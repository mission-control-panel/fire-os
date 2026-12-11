import * as RadixSelect from '@radix-ui/react-select';
import { CaretDownIcon, CheckIcon } from '@phosphor-icons/react';
import type { ReactNode } from 'react';
import { cn } from './cn';

/**
 * Select over Radix. A native `<select>` is the lazier option and would be fine
 * for most needs, but the modules being ported next (tax slabs, insurance
 * providers) need grouped options and a placeholder, which native cannot do
 * accessibly without extra work. Radix is already a dependency.
 */

export interface SelectProps {
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  /** Accessible name. Prefer a visible label wired to `Select.Label`. */
  'aria-label'?: string;
  placeholder?: string;
  children?: ReactNode;
  className?: string;
  disabled?: boolean;
  /** Id for the trigger, so a `<label htmlFor>` can name it. */
  id?: string;
  /** Pre-computed option items. When provided, children is ignored and these
   *  options are rendered as SelectItems in order. Each option has `value` and `label`. */
  options?: { value: string; label: string }[];
}

export function Select({
  children,
  className,
  placeholder = 'Select…',
  disabled,
  options,
  id,
  ...rest
}: SelectProps) {
  return (
    <RadixSelect.Root {...rest} disabled={disabled}>
      <RadixSelect.Trigger
        id={id}
        className={cn(
          'inline-flex min-h-10 w-full cursor-pointer items-center justify-between gap-2 rounded-lg',
          'border border-(--color-border) bg-(--color-surface) px-3 py-2 text-sm shadow-sm',
          'text-(--color-foreground) transition-[border-color,box-shadow] duration-200 motion-reduce:transition-none hover:border-(--color-muted-foreground)',
          'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-ring)',
          'disabled:pointer-events-none disabled:opacity-50',
          className,
        )}
      >
        <RadixSelect.Value placeholder={placeholder} />
        <RadixSelect.Icon>
          <CaretDownIcon aria-hidden size={14} />
        </RadixSelect.Icon>
      </RadixSelect.Trigger>
      <RadixSelect.Portal>
        <RadixSelect.Content
          className={cn(
            'z-50 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-xl',
            'border border-(--color-border) bg-(--color-surface) shadow-[var(--shadow-popover)]',
          )}
        >
          <RadixSelect.Viewport className="p-1">
            {options ? (
              options.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))
            ) : (
              children
            )}
          </RadixSelect.Viewport>
        </RadixSelect.Content>
      </RadixSelect.Portal>
    </RadixSelect.Root>
  );
}

export function SelectItem({
  className,
  children,
  ...rest
}: RadixSelect.SelectItemProps) {
  return (
    <RadixSelect.Item
      className={cn(
        'relative flex cursor-pointer items-center gap-2 rounded-sm py-1.5 pr-8 pl-3 text-sm',
        'text-(--color-foreground) outline-none select-none',
        'data-[highlighted]:bg-(--color-muted)',
        className,
      )}
      {...rest}
    >
      <SelectItemIndicator />
      <RadixSelect.ItemText>{children}</RadixSelect.ItemText>
    </RadixSelect.Item>
  );
}

function SelectItemIndicator() {
  return (
    <RadixSelect.ItemIndicator className="absolute right-2">
      <CheckIcon aria-hidden size={14} />
    </RadixSelect.ItemIndicator>
  );
}

export function SelectGroup({ children, ...rest }: RadixSelect.SelectGroupProps) {
  return <RadixSelect.Group {...rest}>{children}</RadixSelect.Group>;
}

export function SelectLabel({ className, ...rest }: RadixSelect.SelectLabelProps) {
  return (
    <RadixSelect.Label
      className={cn('px-3 py-1.5 text-xs font-semibold text-(--color-muted-foreground)', className)}
      {...rest}
    />
  );
}
