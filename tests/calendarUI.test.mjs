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

function modelCalendar(run) {
    const previous = { HTMLElement: globalThis.HTMLElement, customElements: globalThis.customElements, document: globalThis.document };
    let Element;
    globalThis.HTMLElement = class { attachShadow() { this.shadowRoot = {}; } };
    globalThis.customElements = { get: () => Element, define: (_, constructor) => { Element = constructor; } };
    globalThis.document = { createElement: () => new Element() };
    try { run(Calendar.connect(null)); }
    finally { for (const [key, value] of Object.entries(previous)) globalThis[key] = value; }
}

test('today schedule splits at midnight, preserves task records and stable card identities', () => modelCalendar(calendar => {
    const start = new Date(2026, 10, 14, 23, 45).getTime();
    const task = {id: 'a', text: 'Task', color: 'blue', completesAt: start + 3600000};
    calendar.taskSchedule = {tasks: [task], segments: [
        {type: 'task', taskId: 'a', text: task.text, start, end: start + 3600000},
        {type: 'break', start: start + 3600000, end: start + 3900000}
    ]};
    const events = calendar._localEvents();
    assert.equal(events.length, 3);
    assert.equal(new Date(events[0].end.dateTime).getHours(), 0);
    assert.equal(new Date(events[1].start.dateTime).getDate(), 15);
    assert.deepEqual(events[0]._task, {id: 'a', text: 'Task'});
    assert.equal(events[2]._task, undefined);
    calendar._taskSchedule.segments[0].start += 60000;
    assert.equal(calendar._localEvents()[0].id, events[0].id);
}));

test('an unconnected calendar renders its local schedule without an error', async () => {
    let completion;
    modelCalendar(calendar => {
        let renders = 0;
        calendar._render = () => { renders++; };
        completion = calendar.refresh().then(() => {
            assert.equal(renders, 1);
            assert.equal(calendar._error, '');
        });
    });
    await completion;
});

test('initial Now scrolling waits for a visible viewport and uses configured time rows', () => modelCalendar(calendar => {
    const scroller = {clientHeight: 0, scrollTop: 0};
    calendar.shadowRoot = {querySelector: () => scroller};
    const now = new Date(2026, 10, 14, 10, 7);
    calendar._scrollToCurrentTime(now);
    assert.equal(calendar._hasInitialScroll, false);
    assert.equal(scroller.scrollTop, 0);
    scroller.clientHeight = 600;
    calendar._slotOffsets = calendar._slotOffsets.map((offset, slot) => offset + (slot >= 36 ? 100 : 0));
    calendar._scrollToCurrentTime(now);
    assert.equal(calendar._hasInitialScroll, true);
    assert.equal(scroller.scrollTop, calendar._slotTop(40) + 7 / 15 * 18 - 72);
}));

test('Now restores today after navigation before fitting and scrolling the visible calendar', async () => {
    let completion;
    modelCalendar(calendar => {
        const actions = [];
        calendar._date = new Date(2000, 0, 1);
        calendar.refresh = async () => { actions.push('refresh'); };
        calendar._layoutTimeGrid = () => actions.push('fit');
        calendar._scrollToCurrentTime = () => actions.push('scroll');
        completion = calendar.scrollToNow().then(() => {
            assert.equal(calendar.date.toDateString(), new Date().toDateString());
            assert.deepEqual(actions, ['refresh', 'fit', 'scroll']);
        });
    });
    await completion;
});

test('default sleep range omits midnight through 6 AM from calendar coordinates', () => modelCalendar(calendar => {
    assert.equal(calendar.sleepRange, '0:00-6:00');
    assert.equal(calendar._slotTop(0), 0);
    assert.equal(calendar._slotTop(24), 0);
    assert.equal(calendar._slotTop(28), 72);
    assert.equal(calendar._slotTop(96), 72 * 18);
    assert.equal(calendar._slotAtY(0), 24);
    assert.equal(calendar._visibleSlotCount(0, 24), 0);
    assert.equal(calendar._visibleSlotCount(20, 28), 4);
    assert.equal(calendar._visibleStartSlot(8), 24);
}));

test('sleep range supports overnight intervals, attribute changes and showing all hours', () => modelCalendar(calendar => {
    calendar.sleepRange = '22:00-6:00';
    assert.equal(calendar._slotTop(96), 64 * 18);
    assert.equal(calendar._slotAtY(0), 24);
    assert.equal(calendar._slotAtY(calendar._slotTop(96)), 88);
    assert.equal(calendar._visibleStartSlot(95), 87);
    assert.equal(calendar._visibleSlotCount(86, 94), 2);
    calendar.attributeChangedCallback('sleep-range', null, '1:15-7:30');
    assert.equal(calendar._isVisibleSlot(4), true);
    assert.equal(calendar._isVisibleSlot(5), false);
    assert.equal(calendar._isVisibleSlot(30), true);
    calendar.sleepRange = null;
    assert.equal(calendar._slotTop(96), 96 * 18);
    assert.equal(calendar._slotAtY(0), 0);
    calendar.attributeChangedCallback('sleep-range', '1:15-7:30', null);
    assert.equal(calendar.sleepRange, '0:00-6:00');
}));

test('sleep range validates boundaries without changing the last valid configuration', () => modelCalendar(calendar => {
    for (const value of ['oops', '24:00-6:00', '0:00-25:00', '0:00-6:10', '0:00-24:00']) {
        assert.throws(() => { calendar.sleepRange = value; }, RangeError);
        assert.equal(calendar.sleepRange, '0:00-6:00');
    }
    calendar.sleepRange = '22:00-24:00';
    assert.equal(calendar._slotTop(96), 88 * 18);
    calendar.sleepRange = '';
    assert.equal(calendar._slotTop(96), 96 * 18);
}));


test('calendar task boxes request a modal on click or keyboard without mounting task editors', () => modelCalendar(calendar => {
    const createBox = () => ({style: {}, dataset: {}, attributes: {}, listeners: {},
        classList: {add() {}},
        setAttribute(name, value) { this.attributes[name] = value; },
        addEventListener(name, handler) { this.listeners[name] = handler; }
    });
    globalThis.document.createElement = createBox;
    const events = [];
    calendar.dispatchEvent = event => events.push(event);
    const event = {id: 'local:a', summary: 'Write report', _local: true, _task: {id: 'a'},
        start: {dateTime: '2026-11-14T09:00:00'}, end: {dateTime: '2026-11-14T09:30:00'}};
    const box = calendar._renderEventBox({event, startSlot: 36, endSlot: 38, col: 0, totalCols: 1});
    assert.equal(box.attributes.role, 'button');
    assert.equal(box.tabIndex, 0);
    assert.equal(box.textContent, 'Write report');
    assert.equal(box.style.height, '34px');
    box.listeners.click({stopPropagation() {}});
    box.listeners.keydown({key: 'Enter', preventDefault() {}, stopPropagation() {}});
    box.listeners.keydown({key: ' ', preventDefault() {}, stopPropagation() {}});
    assert.deepEqual(events.map(event => [event.type, event.detail.taskId, event.composed]), [
        ['calendar:task-open', 'a', true], ['calendar:task-open', 'a', true], ['calendar:task-open', 'a', true]
    ]);
    const pause = calendar._renderEventBox({event: {...event, summary: 'Break', _task: undefined}, startSlot: 38, endSlot: 39, col: 0, totalCols: 1});
    assert.equal(pause.attributes.role, undefined);
    assert.equal(pause.listeners.click, undefined);
}));
