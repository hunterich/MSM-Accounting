/**
 * Focus helpers for dialogs that keep keyboard focus inside themselves.
 * The trap decision is a pure function so it can be tested without a DOM.
 */
export const FOCUSABLE_SELECTOR = [
    'a[href]', 'button:not([disabled])', 'input:not([disabled]):not([type="hidden"])',
    'select:not([disabled])', 'textarea:not([disabled])', '[tabindex]:not([tabindex="-1"])',
].join(',');

/** Focusable, visible elements inside `root`, in tab order of the DOM. */
export function focusableWithin(root: HTMLElement): HTMLElement[] {
    return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
        .filter((el) => !el.hasAttribute('inert') && el.getClientRects().length > 0);
}

/**
 * Where Tab (or Shift+Tab) should move focus so it never leaves the dialog.
 * Returns null when the browser's own move stays inside and can go ahead.
 */
export function trapTarget<T>(items: readonly T[], active: T | null, shift: boolean): T | null {
    if (items.length === 0) return null;
    const first = items[0];
    const last = items[items.length - 1];
    const index = active === null ? -1 : items.indexOf(active);
    if (index === -1) return shift ? last : first;
    if (shift && index === 0) return last;
    if (!shift && index === items.length - 1) return first;
    return null;
}
