import { useEffect, useState } from 'react';
import { MoonIcon, SunIcon } from '@phosphor-icons/react';

const STORAGE_KEY = 'fire-os-theme';
type Theme = 'light' | 'dark';

function readStoredTheme(): Theme | null {
  const stored = localStorage.getItem(STORAGE_KEY);
  return stored === 'light' || stored === 'dark' ? stored : null;
}

/**
 * Manual dark-mode override.
 *
 * With no stored preference the `data-theme` attribute is left unset so the CSS
 * `@media (prefers-color-scheme)` rule decides, which is the spec's
 * system-default behaviour. An explicit choice is persisted under
 * `fire-os-theme` and always wins over the system preference.
 */
export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme | null>(readStoredTheme);

  useEffect(() => {
    const root = document.documentElement;
    if (theme) {
      root.dataset.theme = theme;
    } else {
      delete root.dataset.theme;
    }
  }, [theme]);

  const isDark = theme
    ? theme === 'dark'
    : typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches;

  const apply = (next: Theme) => {
    setTheme(next);
    localStorage.setItem(STORAGE_KEY, next);
    document.documentElement.dataset.theme = next;
    window.dispatchEvent(new Event('themeChanged'));
  };

  return (
    <button
      type="button"
      id="theme-toggle"
      role="switch"
      aria-checked={isDark}
      aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
      onClick={() => apply(isDark ? 'light' : 'dark')}
      className="inline-flex min-h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-(--color-border) bg-transparent px-2.5 py-1.5 text-xs font-medium whitespace-nowrap text-(--color-foreground) transition-colors duration-150 hover:bg-(--color-surface-raised) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-secondary) motion-reduce:transition-none"
    >
      {isDark ? <MoonIcon aria-hidden size={14} /> : <SunIcon aria-hidden size={14} />}
      <span>{isDark ? 'Dark' : 'Light'}</span>
    </button>
  );
}
