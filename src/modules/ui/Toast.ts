/**
 * Toast Component - Toast notification system
 * Displays temporary notifications at bottom-right with auto-dismiss
 *
 * The imperative `showToast`/`dismissToast` API is the single source of truth
 * and keeps its long-standing signature: 40 call sites go through the
 * `showToast` feature port. Rendering is delegated to whichever consumer is
 * mounted: the React `Toaster` in `src/app/ui` subscribes via
 * `subscribeToasts()` and renders through Radix; until that happens toasts are
 * rendered imperatively into `#toast-container`, so notifications fired before
 * the React tree mounts (session bootstrap, early errors) are not lost.
 */

export type ToastType = 'info' | 'success' | 'error' | 'warning';

export interface ToastItem {
  id: string;
  message: string;
  type: ToastType;
  /** Auto-dismiss delay in ms; <= 0 keeps the toast until manually dismissed. */
  duration: number;
}

type ToastListener = (items: ToastItem[]) => void;

const listeners = new Set<ToastListener>();
let toastItems: ToastItem[] = [];
/** Auto-dismiss timers, kept in every rendering mode so dismiss clears them. */
const timeouts = new Map<string, ReturnType<typeof setTimeout>>();
let toastContainer: HTMLElement | null = null;
/** DOM fallback instances; active only until a React Toaster subscribes. */
const domElements = new Map<string, HTMLElement>();
let toastCounter = 0;
let domActive = true;

/**
 * Initialize toast container (called once on app startup)
 */
export function initToastContainer(): void {
  if (toastContainer || typeof document === 'undefined') return;

  toastContainer = document.createElement('div');
  toastContainer.id = 'toast-container';
  toastContainer.style.cssText = `
    position: fixed;
    bottom: 1.5rem;
    right: 1.5rem;
    display: flex;
    flex-direction: column;
    gap: 1rem;
    z-index: 1500;
    pointer-events: none;
    max-width: 400px;
  `;
  document.body.appendChild(toastContainer);
}

/**
 * Show a toast notification
 * @param message Toast message
 * @param duration Auto-dismiss duration in milliseconds (default 3000)
 * @param type Toast type: 'info' | 'success' | 'error' | 'warning'
 */
export function showToast(
  message: string,
  duration: number = 3000,
  type: ToastType = 'info'
): string {
  const item: ToastItem = {
    id: `toast-${toastCounter++}`,
    message,
    type,
    duration,
  };
  toastItems = [...toastItems, item];

  if (domActive) renderDomToast(item);
  if (duration > 0) {
    timeouts.set(item.id, setTimeout(() => dismissToast(item.id), duration));
  }
  emitToastChange();

  return item.id;
}

/**
 * Dismiss a specific toast by ID
 * @param toastId Toast ID from showToast return
 */
export function dismissToast(toastId: string): void {
  if (!toastItems.some((item) => item.id === toastId)) return;
  toastItems = toastItems.filter((item) => item.id !== toastId);

  const timeout = timeouts.get(toastId);
  if (timeout !== undefined) {
    clearTimeout(timeout);
    timeouts.delete(toastId);
  }

  if (domActive) {
    const element = domElements.get(toastId);
    if (element) {
      // Animate out
      element.style.animation = 'toastSlideOut 300ms ease';
      setTimeout(() => {
        element.remove();
        domElements.delete(toastId);
      }, 300);
    }
  }
  emitToastChange();
}

/**
 * Subscribe to the toast stream. The React `<Toaster>` calls this once on
 * mount; it receives an array snapshot on every change and an immediate
 * snapshot of the current toasts. While subscribed, the DOM fallback renderer
 * is disabled and toasts render only through the subscriber.
 *
 * @returns An unsubscribe function; when the last subscriber leaves, pending
 * toasts resume rendering through the DOM fallback.
 */
export function subscribeToasts(listener: ToastListener): () => void {
  listeners.add(listener);
  if (domActive) {
    domActive = false;
    // Hand rendered toasts over to the subscriber, which renders the snapshot.
    for (const element of domElements.values()) element.remove();
    domElements.clear();
  }
  listener(toastItems);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      domActive = true;
      for (const item of toastItems) renderDomToast(item);
    }
  };
}

function emitToastChange(): void {
  for (const listener of listeners) listener(toastItems);
}

/**
 * Imperative DOM fallback, used only until a React Toaster subscribes. Mirrors
 * the original `showToast` markup so the pre-React window behaves identically.
 */
function renderDomToast(item: ToastItem): void {
  if (typeof document === 'undefined') return;
  if (!toastContainer) initToastContainer();

  const toast = document.createElement('div');
  toast.id = item.id;
  toast.setAttribute('role', 'status');
  toast.setAttribute('aria-live', 'polite');

  const { accentVar, icon } = getToastColors(item.type);

  toast.style.cssText = `
    background: var(--card-bg);
    border: 1px solid var(--border-primary);
    border-left: 3px solid ${accentVar};
    border-radius: 12px;
    padding: 0.875rem 1rem;
    color: var(--text-primary);
    font-size: 0.9rem;
    box-shadow: var(--shadow-popover, 0 12px 32px -8px rgb(15 23 42 / 0.18));
    display: flex;
    align-items: flex-start;
    gap: 0.75rem;
    animation: toastSlideIn 300ms ease;
    pointer-events: auto;
    word-break: break-word;
    min-height: 2.5rem;
  `;

  // Icon (inline SVG, same glyphs as the React Toaster)
  const iconEl = document.createElement('span');
  iconEl.innerHTML = icon;
  iconEl.setAttribute('aria-hidden', 'true');
  iconEl.style.cssText = `
    color: ${accentVar};
    flex-shrink: 0;
    margin-top: 1px;
    display: inline-flex;
  `;

  // Message
  const messageEl = document.createElement('span');
  messageEl.textContent = item.message;
  messageEl.style.cssText = `
    flex: 1;
  `;

  // Close button
  const closeBtn = document.createElement('button');
  closeBtn.setAttribute('aria-label', 'Dismiss notification');
  closeBtn.innerHTML =
    '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" stroke-linecap="round"/></svg>';
  closeBtn.style.cssText = `
    background: none;
    border: none;
    color: var(--text-secondary);
    cursor: pointer;
    padding: 0.25rem;
    font-size: 1rem;
    flex-shrink: 0;
    display: inline-flex;
    transition: color 200ms ease;
  `;

  closeBtn.addEventListener('mouseenter', () => {
    closeBtn.style.color = 'var(--text-primary)';
  });

  closeBtn.addEventListener('mouseleave', () => {
    closeBtn.style.color = 'var(--text-secondary)';
  });

  closeBtn.addEventListener('click', () => {
    dismissToast(item.id);
  });

  toast.appendChild(iconEl);
  toast.appendChild(messageEl);
  toast.appendChild(closeBtn);

  toastContainer!.appendChild(toast);
  domElements.set(item.id, toast);
}

/**
 * Get toast styling based on type. Accent is a theme token; the icon is an
 * inline SVG mirroring the React Toaster glyphs in `src/app/ui/Toast.tsx`.
 */
function getToastColors(type: ToastType): {
  accentVar: string;
  icon: string;
} {
  const svg = (paths: string) =>
    `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">${paths}</svg>`;
  const colors: Record<ToastType, { accentVar: string; icon: string }> = {
    success: {
      accentVar: 'var(--color-accent)',
      icon: svg('<path d="M20 6 9 17l-5-5" stroke-linecap="round" stroke-linejoin="round"/>'),
    },
    error: {
      accentVar: 'var(--color-destructive)',
      icon: svg('<path d="M18 6 6 18M6 6l12 12" stroke-linecap="round"/>'),
    },
    warning: {
      accentVar: 'var(--color-warning)',
      icon: svg(
        '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 9v4" stroke-linecap="round"/><path d="M12 17h.01" stroke-linecap="round"/>',
      ),
    },
    info: {
      accentVar: 'var(--color-primary)',
      icon: svg(
        '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4" stroke-linecap="round"/><path d="M12 8h.01" stroke-linecap="round"/>',
      ),
    },
  };

  return colors[type];
}