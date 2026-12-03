// Grow a textarea to show all of its text, with no inner scrollbar.
// Cards often render before they are laid out (detached, or inside a hidden tab), when
// scrollHeight is 0; autoFitTextarea re-fits once the textarea has a real width.

const lastWidths = new WeakMap();
let observer = null;

export function fitTextarea(textarea, { min = 30 } = {}) {
    if (!textarea) return;
    textarea.style.height = 'auto';
    const contentHeight = textarea.scrollHeight;
    if (!contentHeight) return; // not laid out yet; the observer fits it later
    let borders = 0;
    if (typeof getComputedStyle === 'function') {
        const style = getComputedStyle(textarea);
        if (style.boxSizing === 'border-box') borders = (parseFloat(style.borderTopWidth) || 0) + (parseFloat(style.borderBottomWidth) || 0);
    }
    textarea.style.height = `${Math.max(min, Math.ceil(contentHeight + borders))}px`;
}

export function autoFitTextarea(textarea, options) {
    if (!textarea) return;
    textarea._fitOptions = options;
    fitTextarea(textarea, options);
    if (typeof ResizeObserver === 'undefined' || lastWidths.has(textarea)) return;
    observer ??= new ResizeObserver((entries) => {
        for (const { target, contentRect } of entries) {
            if (!target.isConnected) {
                observer.unobserve(target);
                lastWidths.delete(target);
                continue;
            }
            // Only width changes alter wrapping; ignoring height avoids reacting to our own resize.
            if (!contentRect.width || contentRect.width === lastWidths.get(target)) continue;
            lastWidths.set(target, contentRect.width);
            fitTextarea(target, target._fitOptions);
        }
    });
    lastWidths.set(textarea, 0);
    observer.observe(textarea);
    globalThis.document?.fonts?.ready?.then(() => fitTextarea(textarea, textarea._fitOptions));
}
