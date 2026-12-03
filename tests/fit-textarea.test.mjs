import test from 'node:test';
import assert from 'node:assert/strict';

test('text boxes fit all their text, waiting for layout before the first measurement', async () => {
    let callback;
    const observed = [];
    globalThis.ResizeObserver = class {
        constructor(fn) { callback = fn; }
        observe(target) { observed.push(target); }
        unobserve(target) { observed.splice(observed.indexOf(target), 1); }
    };
    try {
        const { autoFitTextarea } = await import(`../js/fit-textarea.js?${Date.now()}`);
        const textarea = { style: {}, scrollHeight: 0, isConnected: true };

        autoFitTextarea(textarea, { min: 30 });
        assert.equal(textarea.style.height, 'auto', 'an unlaid-out box is left to size naturally');

        textarea.scrollHeight = 420; // laid out: long text, well past the old 150px cap
        callback([{ target: textarea, contentRect: { width: 300 } }]);
        assert.equal(textarea.style.height, '420px');

        textarea.scrollHeight = 12;
        callback([{ target: textarea, contentRect: { width: 600 } }]);
        assert.equal(textarea.style.height, '30px', 'short text keeps the minimum height');

        textarea.scrollHeight = 999;
        callback([{ target: textarea, contentRect: { width: 600 } }]);
        assert.equal(textarea.style.height, '30px', 'height-only changes do not trigger a refit');

        textarea.isConnected = false;
        callback([{ target: textarea, contentRect: { width: 0 } }]);
        assert.equal(observed.length, 0, 'removed boxes stop being observed');
    } finally {
        delete globalThis.ResizeObserver;
    }
});
