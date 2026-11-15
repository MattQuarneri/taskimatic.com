import test from 'node:test';
import assert from 'node:assert/strict';
import { Calendar } from '../js/calendarUI.js';

function field(value = '') {
    const listeners = new Map();
    return {
        value,
        addEventListener(type, listener) { listeners.set(type, listener); },
        change(value) { this.value = value; listeners.get('change')?.(); },
        input(value) { this.value = value; listeners.get('input')?.(); }
    };
}

test('event editor preserves duration when moving either endpoint', () => {
    const previous = { HTMLElement: globalThis.HTMLElement, customElements: globalThis.customElements, document: globalThis.document };
    let Element;
    let dialog;
    globalThis.HTMLElement = class {
        attachShadow() { this.shadowRoot = { querySelector: () => dialog }; }
    };
    globalThis.customElements = { get: () => Element, define: (_, constructor) => { Element = constructor; } };
    globalThis.document = { createElement: () => new Element() };
    try {
        const calendar = Calendar.connect({});
        const open = (isDraft = false) => {
            const form = field();
            for (const name of ['summary', 'start', 'end', 'location', 'attendees', 'description']) form[name] = field();
            const control = field();
            dialog = {
                innerHTML: '',
                querySelector: (selector) => selector === 'form' ? form : control,
                addEventListener() {},
                showModal() {}
            };
            calendar._openMoreDialog({
                _isDraft: isDraft,
                start: { dateTime: '2026-11-16T09:00:00' },
                end: { dateTime: '2026-11-16T10:00:00' }
            });
            return form;
        };

        const form = open();
        form.start.change('2026-11-16T11:00');
        assert.equal(form.end.value, '2026-11-16T12:00');
        form.end.change('2026-11-16T10:00');
        assert.equal(form.start.value, '2026-11-16T09:00');
        form.end.change('2026-11-16T10:30');
        assert.equal(form.start.value, '2026-11-16T09:00');
        form.start.change('2026-11-16T23:30');
        assert.equal(form.end.value, '2026-11-17T01:00');
        form.end.change('2026-11-16T00:30');
        assert.equal(form.start.value, '2026-11-15T23:00');
        form.end.change(form.start.value);
        assert.equal(form.start.value, '2026-11-15T23:00');
        form.start.change('');
        assert.equal(form.end.value, '2026-11-15T23:00');

        const draft = open(true);
        draft.start.change('2026-11-16T11:00');
        assert.equal(draft.end.value, '2026-11-16T11:15');
        draft.end.change('2026-11-16T10:00');
        assert.equal(draft.start.value, '2026-11-16T09:45');

        const picker = open();
        picker.start.input('2026-11-16T13:00');
        assert.equal(picker.end.value, '2026-11-16T14:00');
        picker.start.change(picker.start.value);
        assert.equal(picker.end.value, '2026-11-16T14:00');
        picker.end.input('2026-11-16T12:00');
        assert.equal(picker.start.value, '2026-11-16T11:00');
        picker.end.change(picker.end.value);
        assert.equal(picker.start.value, '2026-11-16T11:00');
    } finally {
        for (const [key, value] of Object.entries(previous)) {
            if (value === undefined) delete globalThis[key];
            else globalThis[key] = value;
        }
    }
});
