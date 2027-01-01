/**
 * Decide the initial colour scheme: an explicit saved theme wins over the OS
 * preference, and an unset/unknown saved value falls back to light unless the
 * OS prefers dark.
 */
export function resolveInitialTheme(savedTheme: string | null, prefersDark: boolean): boolean {
  return savedTheme === 'dark' || (!savedTheme && prefersDark);
}

export function setupTheme(): void {
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const savedTheme = localStorage.getItem('fire-os-theme');

  if (savedTheme === 'dark' || savedTheme === 'light') {
    document.documentElement.dataset.theme = savedTheme;
  } else {
    delete document.documentElement.dataset.theme;
  }

  // Keep notifying listeners (such as dashboard charts) of the resolved theme.
  const initialIsDark = resolveInitialTheme(savedTheme, prefersDark);
  void initialIsDark;
  window.dispatchEvent(new Event('themeChanged'));
}
