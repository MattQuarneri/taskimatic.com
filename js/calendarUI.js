/**
 * Standalone interactive Calendar Web Component (<calendar-ui>).
 * Shared by taskimatic.com (js/calendarUI.js) and MENTIC (public/webcomp/calendar-ui.js);
 * keep the two copies identical so either can be dropped into the other app.
 *
 * Connect to any compatible calendar provider (e.g. gTools or msTools) via:
 *   Calendar.connect(gTools, { mode: 'day' | 'week', date, calendarId, sleepRange: '0:00-6:00' })
 * or use the element directly (importing this module defines <calendar-ui>).
 *
 * Data inputs:
 *   el.provider      editable calendar provider (getEvents/newEvent/updateEvent/deleteEvent/getColors).
 *                    With none set, events are stored in this browser via createLocalCalendarProvider().
 *   el.taskSchedule  { tasks, segments } from taskimatic's buildTodaySchedule(); click → 'calendar:task-open'
 *   el.localEvents   read-only items: [{ id, title, start, end, color?, source?, kind?, data? }];
 *                    click → 'calendar:item-open' with { item } (kind 'task' also fires 'calendar:task-open')
 *
 * Theming — three layers, each overriding the one before:
 *   1. theme="taskimatic" (fixed light parchment palette) or theme="mentic" (dark; follows MENTIC's tokens.css:
 *      --panel-bg, --text-main, --border-color, --accent-blue, …).
 *      No theme attribute keeps the neutral defaults.
 *   2. CSS custom properties set on the element or any ancestor:
 *      --calendar-base-color, --calendar-text-color, --calendar-line-color, --calendar-accent-color,
 *      --calendar-surface-color, --calendar-muted-color, --calendar-now-color, --calendar-danger-color,
 *      --calendar-danger-surface, --calendar-backdrop, --calendar-font-family, --calendar-radius,
 *      --calendar-max-height, --calendar-color-scheme, --calendar-local-mix (how much base color tints local events).
 *   3. ::part() selectors: toolbar, heading, controls, button, calbox, grid, times, day-column, column-header,
 *      event, local-event, dialog.
 */

const FALLBACK_EVENT_COLORS = {
    '1': { background: '#a4bdfc', foreground: '#1d1d1d' },
    '2': { background: '#7ae7bf', foreground: '#1d1d1d' },
    '3': { background: '#dbadff', foreground: '#1d1d1d' },
    '4': { background: '#ff887c', foreground: '#1d1d1d' },
    '5': { background: '#fbd75b', foreground: '#1d1d1d' },
    '6': { background: '#ffb878', foreground: '#1d1d1d' },
    '7': { background: '#46d6db', foreground: '#1d1d1d' },
    '8': { background: '#e1e1e1', foreground: '#1d1d1d' },
    '9': { background: '#5484ed', foreground: '#ffffff' },
    '10': { background: '#51b749', foreground: '#ffffff' },
    '11': { background: '#dc2127', foreground: '#ffffff' }
};

const DRAFT_EVENT_ID = '__draft__';

const COLOR_NAMES = {
    '1': 'Lavender', '2': 'Sage', '3': 'Grape', '4': 'Flamingo',
    '5': 'Banana', '6': 'Tangerine', '7': 'Peacock', '8': 'Graphite',
    '9': 'Blueberry', '10': 'Basil', '11': 'Tomato'
};

function ordinalDay(n) {
    const mod100 = n % 100;
    if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
    switch (n % 10) {
        case 1: return `${n}st`;
        case 2: return `${n}nd`;
        case 3: return `${n}rd`;
        default: return `${n}th`;
    }
}

function formatDayHeader(date) {
    const dayName = new Intl.DateTimeFormat('en-US', { weekday: 'long' }).format(date);
    const monthName = new Intl.DateTimeFormat('en-US', { month: 'long' }).format(date);
    return `${dayName}, ${monthName} ${ordinalDay(date.getDate())}, ${date.getFullYear()}`;
}

function formatWeekHeader(startDate, endDate) {
    const startMonth = new Intl.DateTimeFormat('en-US', { month: 'long' }).format(startDate);
    const endMonth = new Intl.DateTimeFormat('en-US', { month: 'long' }).format(endDate);
    if (startDate.getFullYear() !== endDate.getFullYear()) {
        return `${startMonth} ${startDate.getFullYear()} – ${endMonth} ${endDate.getFullYear()}`;
    }
    if (startMonth !== endMonth) {
        return `${startMonth} – ${endMonth} ${startDate.getFullYear()}`;
    }
    return `${startMonth} ${startDate.getFullYear()}`;
}

function localDateKey(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

function isoWeekNumber(date) {
    const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    const dayNum = d.getUTCDay() || 7;
    d.setUTCDate(d.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
    return Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
}

function parseDateProp(val) {
    if (val instanceof Date && !Number.isNaN(val.getTime())) return new Date(val.getFullYear(), val.getMonth(), val.getDate());
    if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val.trim())) {
        const [y, m, d] = val.trim().split('-').map(Number);
        return new Date(y, m - 1, d);
    }
    const parsed = new Date(val || Date.now());
    return Number.isNaN(parsed.getTime()) ? new Date() : new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
}

// Sleep boundaries follow the calendar's 15-minute time boxes. Empty/null shows all hours.
function parseSleepRange(value) {
    if (value == null || String(value).trim() === '') return null;
    const match = /^(\d{1,2}):([0-5]\d)\s*-\s*(\d{1,2}):([0-5]\d)$/.exec(String(value).trim());
    if (!match) throw new RangeError('sleepRange must use H:MM-H:MM, for example 0:00-6:00.');
    const [, startHour, startMinute, endHour, endMinute] = match.map(Number);
    const start = startHour * 60 + startMinute;
    const end = endHour * 60 + endMinute;
    if (startHour > 23 || endHour > 24 || end > 1440 || start % 15 || end % 15 || start === 0 && end === 1440) {
        throw new RangeError('sleepRange must leave visible time and use 15-minute boundaries between 0:00 and 24:00.');
    }
    return start === end ? null : { start: start / 15, end: end / 15 };
}

function layoutOverlappingSlots(timedEvents, isVisible = () => true) {
    const items = timedEvents.map((ev) => {
        const s = new Date(ev.start.dateTime);
        const e = new Date(ev.end?.dateTime || s.getTime() + 15 * 60 * 1000);
        const startMin = s.getHours() * 60 + s.getMinutes();
        const rawEndMin = e.getHours() * 60 + e.getMinutes() + (e.getDate() !== s.getDate() ? 24 * 60 : 0);
        const startSlot = Math.floor(startMin / 15);
        const endSlot = Math.max(startSlot + 1, Math.ceil(rawEndMin / 15));
        return { event: ev, startSlot, endSlot, col: 0, totalCols: 1 };
    }).filter(isVisible).sort((a, b) => a.startSlot - b.startSlot || a.endSlot - b.endSlot);

    const clusters = [];
    let current = [];
    let clusterEnd = -1;
    for (const item of items) {
        if (current.length === 0 || item.startSlot < clusterEnd) {
            current.push(item);
            clusterEnd = Math.max(clusterEnd, item.endSlot);
        } else {
            clusters.push(current);
            current = [item];
            clusterEnd = item.endSlot;
        }
    }
    if (current.length) clusters.push(current);

    for (const cluster of clusters) {
        const colEnds = [];
        for (const item of cluster) {
            let assigned = colEnds.findIndex((end) => end <= item.startSlot);
            if (assigned === -1) {
                assigned = colEnds.length;
                colEnds.push(item.endSlot);
            } else {
                colEnds[assigned] = item.endSlot;
            }
            item.col = assigned;
        }
        const total = colEnds.length;
        for (const item of cluster) item.totalCols = total;
    }
    return items;
}

// Browser-only calendar store so events can be created with no provider connected.
const localCalendarProviders = new Map();

function createLocalCalendarProvider({ storageKey = 'calendar-ui:local-events' } = {}) {
    if (localCalendarProviders.has(storageKey)) return localCalendarProviders.get(storageKey);
    let memory = [];
    const read = () => {
        try {
            if (!globalThis.localStorage) return memory.slice();
            const parsed = JSON.parse(globalThis.localStorage.getItem(storageKey) || '[]');
            return Array.isArray(parsed) ? parsed : [];
        } catch {
            return memory;
        }
    };
    const write = (events) => {
        memory = events;
        try { globalThis.localStorage?.setItem(storageKey, JSON.stringify(events)); } catch { /* storage full or blocked */ }
    };
    const toBoundary = (value) => {
        if (value?.dateTime || value?.date) return value;
        const text = String(value instanceof Date ? value.toISOString() : value);
        return /^\d{4}-\d{2}-\d{2}$/.test(text) ? { date: text } : { dateTime: new Date(text).toISOString() };
    };
    const boundaryTime = (value) => new Date(value?.dateTime || `${value?.date}T00:00:00`).getTime();
    const provider = {
        isLocal: true,
        async getEvents({ start, end } = {}) {
            const from = start ? new Date(start).getTime() : -Infinity;
            const to = end ? new Date(end).getTime() : Infinity;
            return read()
                .filter((event) => boundaryTime(event.start) < to && boundaryTime(event.end) > from)
                .sort((a, b) => boundaryTime(a.start) - boundaryTime(b.start));
        },
        async newEvent({ start, end, ...fields } = {}) {
            const startValue = toBoundary(start || new Date());
            const endValue = end ? toBoundary(end)
                : { dateTime: new Date(boundaryTime(startValue) + 60 * 60 * 1000).toISOString() };
            const event = {
                ...fields,
                summary: fields.summary || '(Untitled)',
                id: `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
                start: startValue,
                end: endValue
            };
            write([...read(), event]);
            return event;
        },
        async updateEvent(id, patch = {}) {
            const events = read();
            const index = events.findIndex((event) => event.id === id);
            if (index === -1) throw new Error('Local event not found.');
            const next = { ...events[index], ...patch, id };
            if (patch.start) next.start = toBoundary(patch.start);
            if (patch.end) next.end = toBoundary(patch.end);
            events[index] = next;
            write(events);
            return next;
        },
        async deleteEvent(id) {
            write(read().filter((event) => event.id !== id));
        }
    };
    localCalendarProviders.set(storageKey, provider);
    return provider;
}

function defineCalendarUIElement() {
    if (typeof customElements === 'undefined' || customElements.get('calendar-ui')) return;

    class CalendarUIElement extends HTMLElement {
        static get observedAttributes() { return ['sleep-range']; }

        attributeChangedCallback(name, oldValue, value) {
            if (name === 'sleep-range' && value !== oldValue) this.sleepRange = value ?? '0:00-6:00';
        }

        constructor() {
            super();
            this.attachShadow({ mode: 'open' });
            this._provider = createLocalCalendarProvider();
            this._sleepRange = '0:00-6:00';
            this._sleepSlots = { start: 0, end: 24 };
            this._slotOffsets = Array.from({ length: 97 }, (_, slot) => Math.max(0, slot - 24) * 18);
            this._mode = 'day';
            this._date = new Date();
            this._calendarId = 'primary';
            this._events = [];
            this._colors = FALLBACK_EVENT_COLORS;
            this._editingEventId = null;
            this._draftEvent = null;
            this._showCalBox = false;
            this._calBoxMonth = null;
            this._loading = false;
            this._error = '';
            this._hasInitialScroll = false;
        }

        set sleepRange(value) {
            const range = parseSleepRange(value);
            this._sleepSlots = range;
            this._sleepRange = range ? `${Math.floor(range.start / 4)}:${String(range.start % 4 * 15).padStart(2, '0')}-${Math.floor(range.end / 4)}:${String(range.end % 4 * 15).padStart(2, '0')}` : null;
            const offsets = [0];
            for (let slot = 0; slot < 96; slot++) offsets.push(offsets.at(-1) + (this._isVisibleSlot(slot) ? 18 : 0));
            this._slotOffsets = offsets;
            if (this.isConnected) this._render();
        }
        get sleepRange() { return this._sleepRange; }

        _isVisibleSlot(slot) {
            const range = this._sleepSlots;
            if (slot < 0 || slot >= 96) return false;
            if (!range) return true;
            return range.start < range.end
                ? slot < range.start || slot >= range.end
                : slot >= range.end && slot < range.start;
        }

        _visibleSlotCount(start, end) {
            let count = 0;
            for (let slot = Math.max(0, start); slot < Math.min(96, end); slot++) {
                if (this._isVisibleSlot(slot)) count++;
            }
            return count;
        }

        _visibleStartSlot(slot) {
            slot = Math.max(0, Math.min(95, slot));
            for (let next = slot; next < 96; next++) if (this._isVisibleSlot(next)) return next;
            for (let previous = slot; previous >= 0; previous--) if (this._isVisibleSlot(previous)) return previous;
        }

        set taskSchedule(schedule) {
            this._taskSchedule = schedule;
            if (this.isConnected) this._render();
        }
        get taskSchedule() { return this._taskSchedule; }

        set localEvents(items) {
            this._extraEvents = Array.isArray(items) ? items : [];
            if (this.isConnected) this._render();
        }
        get localEvents() { return this._extraEvents || []; }

        // Split at local midnight so long spans remain visible on each day.
        _splitAtMidnight(id, startValue, endValue, props) {
            const events = [];
            let start = new Date(startValue);
            const end = new Date(endValue);
            if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return events;
            while (start < end) {
                const midnight = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1);
                const stop = new Date(Math.min(end.getTime(), midnight.getTime()));
                events.push({ id: `${id}:${localDateKey(start)}`, start: { dateTime: start.toISOString() },
                    end: { dateTime: stop.toISOString() }, _local: true, ...props });
                start = stop;
            }
            return events;
        }

        _localEvents() {
            const tasks = new Map((this._taskSchedule?.tasks || []).map(({ color, completesAt, ...task }) => [task.id, task]));
            const scheduled = (this._taskSchedule?.segments || []).flatMap((segment, index) =>
                this._splitAtMidnight(`local:${segment.taskId || 'break'}:${index}`, segment.start, segment.end,
                    { summary: segment.text || 'Break', _task: tasks.get(segment.taskId), _background: segment.color }));
            const extra = this.localEvents.flatMap((item, index) => {
                const start = item.start?.dateTime || item.start;
                const end = item.end?.dateTime || item.end || new Date(new Date(start).getTime() + 15 * 60 * 1000);
                return this._splitAtMidnight(`item:${item.id ?? index}`, start, end, {
                    summary: item.title || item.summary || '(Untitled)', _item: item, _background: item.color,
                    _source: item.source, _task: item.kind === 'task' ? { id: item.taskId || item.id } : undefined
                });
            });
            return [...scheduled, ...extra];
        }

        _slotTop(slot) { return this._slotOffsets[Math.max(0, Math.min(96, slot))]; }

        // Minute-precision mapping that skips hidden (sleep) slots.
        _minuteTop(minute) {
            const slot = Math.max(0, Math.min(96, Math.floor(minute / 15)));
            const top = this._slotTop(slot);
            return slot >= 96 ? top : top + (this._slotTop(slot + 1) - top) * ((minute - slot * 15) / 15);
        }

        _minuteAtY(y) {
            const slot = this._slotAtY(y);
            if (slot >= 96) return 24 * 60;
            const top = this._slotTop(slot);
            const span = this._slotTop(slot + 1) - top;
            return slot * 15 + (span > 0 ? Math.max(0, Math.min(1, (y - top) / span)) * 15 : 0);
        }

        _slotAtY(y) {
            for (let slot = 0; slot < 96; slot++) {
                if (this._isVisibleSlot(slot) && y < this._slotTop(slot + 1)) return slot;
            }
            for (let slot = 95; slot >= 0; slot--) if (this._isVisibleSlot(slot)) return slot + 1;
            return 96;
        }

        _layoutTimeGrid() {
            const root = this.shadowRoot;
            const grid = root.querySelector('.gc-grid');
            if (!grid) return;
            grid.style.height = `${this._slotTop(96)}px`;
            root.querySelectorAll('.gc-slot-line').forEach(line => {
                line.style.top = `${this._slotTop(Number(line.dataset.slot))}px`;
            });
            root.querySelectorAll('.gc-hour-label').forEach(label => {
                label.style.top = `${this._slotTop(Number(label.dataset.slot)) || 8}px`;
            });
        }

        // With no provider, events are kept in this browser (localStorage).
        set provider(toolsObj) {
            this._provider = (toolsObj?.calendar ? toolsObj.calendar : toolsObj) || createLocalCalendarProvider();
            if (this.isConnected) this.refresh();
        }
        get provider() { return this._provider; }

        set mode(val) {
            this._mode = val === 'week' ? 'week' : 'day';
            if (this.isConnected) this.refresh();
        }
        get mode() { return this._mode; }

        set date(val) {
            this._date = parseDateProp(val);
            if (this.isConnected) this.refresh();
        }
        get date() { return this._date; }

        set calendarId(val) {
            this._calendarId = val || 'primary';
            if (this.isConnected) this.refresh();
        }
        get calendarId() { return this._calendarId; }

        connectedCallback() {
            this.refresh();
            this._nowTimer = setInterval(() => this._updateNowLine(), 60000);
        }

        disconnectedCallback() { clearInterval(this._nowTimer); }

        _updateNowLine(now = new Date()) {
            const minutes = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
            const slot = Math.floor(minutes / 15);
            this.shadowRoot.querySelectorAll('.gc-now-line').forEach(line => {
                const visible = line.parentElement.dataset.day === localDateKey(now) && this._isVisibleSlot(slot);
                line.hidden = !visible;
                if (visible) line.style.top = `${this._slotTop(slot) + (minutes % 15) / 15 * (this._slotTop(slot + 1) - this._slotTop(slot))}px`;
            });
        }

        _rangeBounds() {
            const base = parseDateProp(this._date);
            if (this._mode === 'day') {
                const start = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 0, 0, 0, 0);
                const end = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 23, 59, 59, 999);
                return { days: [base], start, end };
            }
            const sunday = new Date(base);
            sunday.setDate(base.getDate() - base.getDay());
            const days = Array.from({ length: 7 }, (_, i) => {
                const d = new Date(sunday);
                d.setDate(sunday.getDate() + i);
                return d;
            });
            const start = new Date(days[0].getFullYear(), days[0].getMonth(), days[0].getDate(), 0, 0, 0, 0);
            const end = new Date(days[6].getFullYear(), days[6].getMonth(), days[6].getDate(), 23, 59, 59, 999);
            return { days, start, end };
        }

        async _loadPalette() {
            if (!this._provider?.getColors) return FALLBACK_EVENT_COLORS;
            try {
                const res = await this._provider.getColors();
                return res?.event || FALLBACK_EVENT_COLORS;
            } catch {
                return FALLBACK_EVENT_COLORS;
            }
        }

        async refresh() {
            if (!this._provider) {
                this._error = '';
                this._events = [];
                this._render();
                return;
            }
            const request = this._refreshRequest = (this._refreshRequest || 0) + 1;
            this._loading = true;
            this._error = '';
            this._render();
            try {
                const { start, end } = this._rangeBounds();
                const [events, palette] = await Promise.all([
                    this._provider.getEvents({ start, end, calendarId: this._calendarId, maxResults: 250 }),
                    this._loadPalette()
                ]);
                if (request !== this._refreshRequest) return;
                this._events = events;
                this._colors = palette;
            } catch (err) {
                if (request !== this._refreshRequest) return;
                this._events = [];
                this._error = err.message || 'Failed to load calendar events.';
            } finally {
                if (request !== this._refreshRequest) return;
                this._loading = false;
                this._render();

            }
        }

        _scrollToCurrentTime(now = new Date()) {
            const scroller = this.shadowRoot?.querySelector('.gc-scroll');
            // Hidden tabs have no scrollable viewport. Retry when Times becomes visible.
            if (!scroller?.clientHeight) return;
            const minutes = now.getHours() * 60 + now.getMinutes();
            const slot = Math.floor(minutes / 15);
            const top = this._slotTop(slot) + (minutes % 15) / 15 * (this._slotTop(slot + 1) - this._slotTop(slot));
            scroller.scrollTop = Math.max(0, top - 72);
            this._hasInitialScroll = true;
        }

        async scrollToNow() {
            const now = new Date();
            if (!this._rangeBounds().days.some(day => localDateKey(day) === localDateKey(now))) {
                this._date = parseDateProp(now);
                await this.refresh();
            }
            this._layoutTimeGrid();
            this._scrollToCurrentTime(now);
        }

        scrollToEvent(event) {
            const scroller = this.shadowRoot?.querySelector('.gc-scroll');
            if (!scroller || !event) return;

            let boxTop = NaN;
            if (event.id) {
                const escapedId = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
                    ? CSS.escape(String(event.id))
                    : String(event.id).replace(/"/g, '\\"');
                const box = this.shadowRoot.querySelector(`.gc-event[data-event-id="${escapedId}"]`);
                if (box) {
                    boxTop = parseFloat(box.style.top);
                }
            }
            if (!Number.isFinite(boxTop) && event.start?.dateTime) {
                const dt = new Date(event.start.dateTime);
                if (!Number.isNaN(dt.getTime())) {
                    const slot = Math.floor((dt.getHours() * 60 + dt.getMinutes()) / 15);
                    boxTop = this._slotTop(slot);
                }
            }
            if (!Number.isFinite(boxTop)) return;

            const top = Math.max(0, boxTop - 72);
            this._hasInitialScroll = true;
            if (typeof scroller.scrollTo === 'function') {
                scroller.scrollTo({ top, behavior: 'smooth' });
            } else {
                scroller.scrollTop = top;
            }
        }

        async _revealAndScrollToEvent(event) {
            const startRaw = event?.start?.dateTime || event?.start?.date;
            if (startRaw) {
                const eventDate = event.start?.dateTime
                    ? new Date(startRaw)
                    : new Date(`${startRaw}T00:00:00`);
                if (!Number.isNaN(eventDate.getTime())) {
                    const eventDayKey = localDateKey(eventDate);
                    const visibleKeys = new Set(this._rangeBounds().days.map(localDateKey));
                    if (!visibleKeys.has(eventDayKey)) {
                        this._date = eventDate;
                        await this.refresh();
                        this.scrollToEvent(event);
                        return;
                    }
                }
            }
            this._render();
            this.scrollToEvent(event);
        }

        _shift(delta) {
            const d = new Date(this._date);
            d.setDate(d.getDate() + (this._mode === 'week' ? delta * 7 : delta));
            this.date = d;
        }

        async _saveInlineEdit(event, inputEl, colorEl, saveBtn, cancelBtn) {
            const newSummary = inputEl.value.trim();
            if (!newSummary) return;
            const newColorId = colorEl.value || undefined;
            inputEl.disabled = true;
            colorEl.disabled = true;
            saveBtn.disabled = true;
            cancelBtn.disabled = true;
            this._error = '';

            try {
                const patch = { summary: newSummary };
                if (newColorId) patch.colorId = newColorId;
                if (event._isDraft) {
                    const created = await this._provider.newEvent({
                        ...patch,
                        start: event.start?.dateTime,
                        end: event.end?.dateTime
                    }, this._calendarId);
                    this._events.push(created);
                    this._draftEvent = null;
                    this._editingEventId = null;
                    await this._revealAndScrollToEvent(created);
                } else {
                    const pendingEnd = this._pendingEndFor(event);
                    if (pendingEnd && new Date(pendingEnd).getTime() !== new Date(event.end?.dateTime).getTime()) {
                        patch.start = new Date(event.start.dateTime).toISOString();
                        patch.end = pendingEnd;
                    }
                    this._pendingEnd = null;
                    const updated = await this._provider.updateEvent(event.id, patch, this._calendarId);
                    const idx = this._events.findIndex((e) => e.id === event.id);
                    if (idx !== -1) this._events[idx] = { ...this._events[idx], ...updated };
                    this._editingEventId = null;
                    this._render();
                }
            } catch (err) {
                this._error = `Save failed: ${err.message}`;
                this._editingEventId = null;
                this._draftEvent = null;
                this._render();
            }
        }

        _renderEventBox(item) {
            const { event, startSlot, endSlot, col, totalCols } = item;
            const top = this._slotTop(startSlot);
            const height = Math.max(16, this._slotTop(endSlot) - top - 2);
            const widthPct = 100 / totalCols;
            const leftPct = col * widthPct;

            const colorEntry = event._isDraft
                ? { background: 'var(--gc-line)', foreground: 'var(--gc-text)' }
                : (this._colors[event.colorId] || { background: 'var(--gc-accent)', foreground: 'var(--gc-base)' });
            const box = document.createElement('div');
            box.className = event._isDraft ? 'gc-event gc-event-draft' : 'gc-event';
            box.setAttribute('part', 'event');
            if (event.id) box.dataset.eventId = String(event.id);
            box.dataset.startSlot = startSlot;
            box.dataset.endSlot = endSlot;
            box.style.top = `${top}px`;
            box.style.height = `${height}px`;
            box.style.left = `calc(${leftPct}% + 2px)`;
            box.style.width = `calc(${widthPct}% - 4px)`;
            box.style.backgroundColor = colorEntry.background;
            box.style.color = colorEntry.foreground;

            if (event._local) {
                box.classList.add('gc-local-event');
                box.setAttribute('part', 'event local-event');
                if (event._item?.kind) box.dataset.kind = event._item.kind;
                box.style.backgroundColor = event._background
                    ? `color-mix(in srgb, var(--gc-base) var(--gc-local-mix), ${event._background})`
                    : 'var(--gc-surface, #f3f4f6)';
                box.style.color = 'var(--gc-text)';
                box.textContent = event.summary;
                const format = value => new Date(value).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
                box.title = `${event.summary}: ${format(event.start.dateTime)}–${format(event.end.dateTime)}${event._source ? ` · ${event._source}` : ''}`;
                if (event._task || event._item) {
                    box.classList.add('gc-task-event');
                    box.setAttribute('role', 'button');
                    box.setAttribute('aria-label', `${box.title} — ${event._item?.actionLabel || 'Edit task'}`);
                    box.tabIndex = 0;
                    const open = () => {
                        if (event._item) this.dispatchEvent(new CustomEvent('calendar:item-open', {
                            detail: { item: event._item }, bubbles: true, composed: true
                        }));
                        if (event._task) this.dispatchEvent(new CustomEvent('calendar:task-open', {
                            detail: { taskId: event._task.id, item: event._item }, bubbles: true, composed: true
                        }));
                    };
                    box.addEventListener('click', event => { event.stopPropagation(); open(); });
                    box.addEventListener('keydown', event => {
                        if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            event.stopPropagation();
                            open();
                        }
                    });
                }
                return box;
            }

            if (this._editingEventId === event.id) {
                box.classList.add('gc-event-editing');
                box.style.zIndex = '20';
                box.style.height = 'auto';
                box.style.minHeight = `${Math.max(height, 64)}px`;

                const form = document.createElement('form');
                form.className = 'gc-edit-form';
                const input = document.createElement('input');
                input.type = 'text';
                input.value = event.summary || '';
                input.setAttribute('aria-label', 'Event title');

                const colorSelect = document.createElement('fieldset');
                colorSelect.className = 'gc-color-picker';
                colorSelect.setAttribute('aria-label', 'Event color');
                colorSelect.value = String(event.colorId || '');
                const colorButtons = [];
                const options = [['', 'Default'], ...Object.entries(COLOR_NAMES)];
                for (const [cid, cname] of options) {
                    const swatch = document.createElement('button');
                    swatch.type = 'button';
                    swatch.className = 'gc-color-swatch';
                    swatch.title = cname;
                    swatch.setAttribute('aria-label', cname);
                    swatch.setAttribute('aria-pressed', String(colorSelect.value === cid));
                    swatch.style.backgroundColor = (this._colors[cid] || FALLBACK_EVENT_COLORS[cid])?.background || '#2563eb';
                    swatch.textContent = colorSelect.value === cid ? '✓' : '';
                    swatch.addEventListener('click', (e) => {
                        e.stopPropagation();
                        colorSelect.value = cid;
                        const previewColor = this._colors[cid] || FALLBACK_EVENT_COLORS[cid]
                            || { background: '#2563eb', foreground: '#ffffff' };
                        box.style.backgroundColor = previewColor.background;
                        box.style.color = previewColor.foreground;
                        colorButtons.forEach(([id, button]) => {
                            button.setAttribute('aria-pressed', String(id === cid));
                            button.textContent = id === cid ? '✓' : '';
                        });
                    });
                    colorButtons.push([cid, swatch]);
                    colorSelect.appendChild(swatch);
                }

                const actions = document.createElement('div');
                actions.className = 'gc-edit-actions';
                const saveBtn = document.createElement('button');
                saveBtn.type = 'submit';
                saveBtn.textContent = 'Save';
                const moreBtn = document.createElement('button');
                moreBtn.type = 'button';
                moreBtn.textContent = 'More';
                const cancelBtn = document.createElement('button');
                cancelBtn.type = 'button';
                cancelBtn.textContent = 'Cancel';

                moreBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const pendingEnd = this._pendingEndFor(event);
                    this._openMoreDialog(pendingEnd ? { ...event, end: { ...event.end, dateTime: pendingEnd } } : event);
                });
                cancelBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this._editingEventId = null;
                    this._draftEvent = null;
                    this._render();
                });
                form.addEventListener('submit', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    this._saveInlineEdit(event, input, colorSelect, saveBtn, cancelBtn);
                });
                input.addEventListener('keydown', (e) => {
                    if (e.key === 'Escape') {
                        this._editingEventId = null;
                        this._draftEvent = null;
                        this._render();
                    }
                });

                actions.append(saveBtn, moreBtn, cancelBtn);
                const controlsRow = document.createElement('div');
                controlsRow.className = 'gc-edit-row';
                controlsRow.append(actions, colorSelect);
                form.append(input);
                const timeDetails = document.createElement('div');
                timeDetails.className = 'gc-edit-time';
                timeDetails.setAttribute('aria-live', 'polite');
                const resizeHandle = document.createElement('div');
                resizeHandle.className = 'gc-resize-handle';
                form.append(timeDetails, controlsRow);
                box.append(form, resizeHandle);
                this._attachLengthResize(box, resizeHandle, event, timeDetails);
                queueMicrotask(() => input.focus());
            } else {
                const startStr = new Date(event.start.dateTime).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
                box.title = `${event.summary || 'Untitled'} (${startStr})${event._source ? ` · ${event._source}` : ''} — Click to edit, drag to move`;
                const titleEl = document.createElement('span');
                titleEl.className = 'gc-event-title';
                titleEl.textContent = event.summary || '(Untitled)';
                const minutes = Math.round((new Date(event.end?.dateTime || event.start.dateTime) - new Date(event.start.dateTime)) / 60000);
                const whenStr = minutes > 0 ? `${startStr} (${minutes} m)` : startStr;
                const timeEl = document.createElement('span');
                timeEl.className = 'gc-event-time';
                timeEl.textContent = event._source ? `${whenStr} · ${event._source}` : whenStr;
                const resizeHandle = document.createElement('div');
                resizeHandle.className = 'gc-resize-handle';
                resizeHandle.title = 'Drag to resize (15 min increments)';
                box.append(titleEl, timeEl, resizeHandle);
                this._attachDragHandlers(box, resizeHandle, item);
            }
            return box;
        }

        // A length change made in the inline editor but not yet saved.
        _pendingEndFor(event) {
            return this._pendingEnd && !event._isDraft && this._pendingEnd.id === event.id ? this._pendingEnd.dateTime : null;
        }

        // Lengthen or shorten an event being edited inline (new or existing) in 5-minute steps. The box never
        // renders smaller than its editor, but the duration keeps tracking the pointer down to 5 minutes.
        // Existing events are left untouched until Save; drafts carry the new end directly.
        _attachLengthResize(box, handle, event, timeDetails) {
            const MIN_MINUTES = 5;
            const start = new Date(event.start.dateTime);
            const dayStart = new Date(start.getFullYear(), start.getMonth(), start.getDate());
            const startMin = (start - dayStart) / 60000;
            const fmt = (d) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
            const savedEnd = this._pendingEndFor(event) || event.end?.dateTime || new Date(start.getTime() + 15 * 60000).toISOString();
            let endMin = (new Date(savedEnd) - dayStart) / 60000;
            const maxEnd = Math.max(24 * 60, endMin);
            this._pendingEnd = null;

            const apply = (minutes, changed = true) => {
                if (changed) {
                    endMin = Math.min(maxEnd, Math.max(startMin + MIN_MINUTES, Math.round(minutes / 5) * 5));
                    const iso = new Date(dayStart.getTime() + endMin * 60000).toISOString();
                    if (event._isDraft) {
                        event.end = { dateTime: iso };
                        if (this._draftEvent) this._draftEvent.end = event.end;
                    } else {
                        this._pendingEnd = { id: event.id, dateTime: iso };
                    }
                }
                const end = new Date(dayStart.getTime() + endMin * 60000);
                const duration = Math.round(endMin - startMin);
                timeDetails.textContent = `${fmt(start)} to ${fmt(end)} (${duration} minute${duration === 1 ? '' : 's'})`;
                handle.setAttribute('aria-valuenow', String(duration));
                handle.setAttribute('aria-valuetext', timeDetails.textContent);
                box.style.minHeight = `${Math.max(64, this._minuteTop(endMin) - this._minuteTop(startMin) - 2)}px`;
            };

            handle.tabIndex = 0;
            handle.setAttribute('role', 'slider');
            handle.setAttribute('aria-label', 'Event length in minutes');
            handle.setAttribute('aria-valuemin', String(MIN_MINUTES));
            handle.setAttribute('aria-valuemax', String(maxEnd - startMin));
            handle.title = 'Drag to change length (5 min steps)';
            apply(endMin, false);

            handle.addEventListener('keydown', (e) => {
                const step = { ArrowDown: 5, ArrowRight: 5, ArrowUp: -5, ArrowLeft: -5 }[e.key];
                if (!step) return;
                e.preventDefault();
                e.stopPropagation();
                apply(endMin + step);
            });

            handle.addEventListener('pointerdown', (e) => {
                if (e.button !== 0) return;
                e.stopPropagation();
                e.preventDefault();
                const startY = e.clientY;
                const endY = this._minuteTop(endMin);
                box.classList.add('gc-event-resizing');
                const onMove = (ev) => apply(this._minuteAtY(endY + ev.clientY - startY));
                const onUp = () => {
                    window.removeEventListener('pointermove', onMove);
                    window.removeEventListener('pointerup', onUp);
                    window.removeEventListener('pointercancel', onUp);
                    box.classList.remove('gc-event-resizing');
                };
                window.addEventListener('pointermove', onMove);
                window.addEventListener('pointerup', onUp);
                window.addEventListener('pointercancel', onUp);
            });
        }

        _attachDragHandlers(box, resizeHandle, item) {
            const { event, startSlot, endSlot } = item;
            const durationSlots = Math.max(1, endSlot - startSlot);

            const commitTimeChange = async (targetDateKey, newStartSlot, newEndSlot) => {
                const origStart = new Date(event.start.dateTime);
                const origEnd = new Date(event.end?.dateTime || origStart.getTime() + durationSlots * 15 * 60 * 1000);
                const [y, m, d] = targetDateKey.split('-').map(Number);
                const newStart = new Date(y, m - 1, d, 0, newStartSlot * 15, 0, 0);
                const newEnd = new Date(y, m - 1, d, 0, newEndSlot * 15, 0, 0);

                if (newStart.getTime() === origStart.getTime() && newEnd.getTime() === origEnd.getTime()) {
                    this._render();
                    return;
                }

                box.classList.add('gc-event-saving');
                this._error = '';
                try {
                    const updated = await this._provider.updateEvent(event.id, {
                        start: newStart.toISOString(),
                        end: newEnd.toISOString()
                    }, this._calendarId);
                    const idx = this._events.findIndex((e) => e.id === event.id);
                    if (idx !== -1) this._events[idx] = { ...this._events[idx], ...updated };
                } catch (err) {
                    this._error = `Update failed: ${err.message}`;
                } finally {
                    this._render();
                }
            };

            resizeHandle.addEventListener('pointerdown', (e) => {
                e.stopPropagation();
                e.preventDefault();
                const startY = e.clientY;
                let currentEndSlot = endSlot;
                const colEl = box.closest('.gc-day-col');
                const dayKey = colEl?.dataset.day || localDateKey(new Date(event.start.dateTime));

                const onMove = (ev) => {
                    const deltaSlots = this._slotAtY(this._slotTop(endSlot) + ev.clientY - startY) - endSlot;
                    currentEndSlot = Math.min(96, Math.max(startSlot + 1, endSlot + deltaSlots));
                    box.style.height = `${Math.max(16, this._slotTop(currentEndSlot) - this._slotTop(startSlot) - 2)}px`;
                };
                const onUp = () => {
                    window.removeEventListener('pointermove', onMove);
                    window.removeEventListener('pointerup', onUp);
                    commitTimeChange(dayKey, startSlot, currentEndSlot);
                };
                window.addEventListener('pointermove', onMove);
                window.addEventListener('pointerup', onUp);
            });

            box.addEventListener('pointerdown', (e) => {
                if (e.target === resizeHandle || e.button !== 0) return;
                e.stopPropagation();
                const startX = e.clientX;
                const startY = e.clientY;
                let moved = false;
                let currentStartSlot = startSlot;
                const cols = [...this.shadowRoot.querySelectorAll('.gc-day-col')];
                let targetCol = box.closest('.gc-day-col');
                const origDayKey = targetCol?.dataset.day || localDateKey(new Date(event.start.dateTime));

                const onMove = (ev) => {
                    if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 5) return;
                    moved = true;
                    box.classList.add('gc-event-dragging');

                    const deltaSlots = this._slotAtY(this._slotTop(startSlot) + ev.clientY - startY) - startSlot;
                    currentStartSlot = this._visibleStartSlot(Math.max(0, Math.min(96 - durationSlots, startSlot + deltaSlots)));
                    currentStartSlot = Math.min(96 - durationSlots, currentStartSlot);
                    box.style.top = `${this._slotTop(currentStartSlot)}px`;

                    if (this._mode === 'week') {
                        const hoveredCol = cols.find((c) => {
                            const r = c.getBoundingClientRect();
                            return ev.clientX >= r.left && ev.clientX <= r.right;
                        });
                        if (hoveredCol && hoveredCol !== targetCol) {
                            targetCol = hoveredCol;
                            targetCol.appendChild(box);
                        }
                    }
                };

                const onUp = () => {
                    window.removeEventListener('pointermove', onMove);
                    window.removeEventListener('pointerup', onUp);
                    box.classList.remove('gc-event-dragging');
                    if (!moved) {
                        if (this._mode === 'week') this._openMoreDialog(event);
                        else {
                            this._editingEventId = event.id;
                            this._pendingEnd = null;
                            this._render();
                        }
                        return;
                    }
                    const finalDayKey = targetCol?.dataset.day || origDayKey;
                    commitTimeChange(finalDayKey, currentStartSlot, currentStartSlot + durationSlots);
                };

                window.addEventListener('pointermove', onMove);
                window.addEventListener('pointerup', onUp);
            });
        }

        _openMoreDialog(event) {
            const root = this.shadowRoot;
            let dialog = root.querySelector('dialog.gc-more-dialog');
            if (!dialog) {
                dialog = document.createElement('dialog');
                dialog.className = 'gc-more-dialog';
                dialog.setAttribute('part', 'dialog');
                dialog.setAttribute('aria-labelledby', 'gc-more-title');
                root.appendChild(dialog);
            }

            const toLocalInput = (iso) => {
                if (!iso) return '';
                const d = new Date(iso);
                if (Number.isNaN(d.getTime())) return '';
                const pad = (n) => String(n).padStart(2, '0');
                return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
            };

            let editUrl = event.htmlLink || '';
            try {
                const eid = editUrl ? new URL(editUrl).searchParams.get('eid') : '';
                if (eid) editUrl = `https://calendar.google.com/calendar/r/eventedit/${encodeURIComponent(eid)}`;
            } catch {
                // Keep htmlLink as-is.
            }

            const colorOptions = ['<option value="">Default</option>']
                .concat(Object.entries(COLOR_NAMES).map(([cid, cname]) => `<option value="${cid}"${event.colorId === cid ? ' selected' : ''}>${cname}</option>`))
                .join('');
            const attendeesVal = (event.attendees || []).map((a) => a.email).filter(Boolean).join(', ');

            const isDraft = Boolean(event._isDraft);
            dialog.innerHTML = `
                <div class="gc-dlg-head">
                    <h4 id="gc-more-title">${isDraft ? 'New Event' : 'Edit Event Details'}</h4>
                    ${editUrl ? `<a class="gc-dlg-ext" href="${editUrl}" target="_blank" rel="noopener">Open Externally &#8599;</a>` : ''}
                </div>
                <form class="gc-dlg-form">
                    <label>Title<input name="summary" type="text" required></label>
                    <div class="gc-dlg-row">
                        <label>Start<input name="start" type="datetime-local"></label>
                        <label>End<input name="end" type="datetime-local"></label>
                    </div>
                    <div class="gc-dlg-row">
                        <label>Location<input name="location" type="text"></label>
                        <label>Color<select name="colorId">${colorOptions}</select></label>
                    </div>
                    <label>Attendees (comma-separated emails)<input name="attendees" type="text"></label>
                    <label>Description<textarea name="description" rows="3"></textarea></label>
                    <div class="gc-dlg-err" hidden></div>
                    <div class="gc-dlg-actions">
                        <button type="button" class="gc-dlg-delete" data-action="delete"${isDraft ? ' hidden' : ''}>Delete</button>
                        <span class="gc-dlg-spacer"></span>
                        <button type="button" data-action="cancel" autofocus>Cancel</button>
                        <button type="submit" class="gc-dlg-save">Save</button>
                    </div>
                </form>
            `;

            const form = dialog.querySelector('form');
            form.summary.value = event.summary || '';
            form.start.value = toLocalInput(event.start?.dateTime);
            form.end.value = toLocalInput(event.end?.dateTime);
            form.location.value = event.location || '';
            form.attendees.value = attendeesVal;
            form.description.value = event.description || '';

            const originalDuration = new Date(event.end?.dateTime).getTime() - new Date(event.start?.dateTime).getTime();
            let duration = !isDraft && originalDuration > 0 ? originalDuration : 15 * 60 * 1000;
            const updateStart = () => {
                const start = new Date(form.start.value).getTime();
                if (!Number.isFinite(start)) return;
                form.end.value = toLocalInput(start + duration);
            };
            const updateEnd = () => {
                const start = new Date(form.start.value).getTime();
                const end = new Date(form.end.value).getTime();
                if (!Number.isFinite(start) || !Number.isFinite(end)) return;
                if (end < start) {
                    form.start.value = toLocalInput(end - duration);
                } else if (end > start) {
                    duration = end - start;
                }
            };
            form.start.addEventListener('input', updateStart);
            form.start.addEventListener('change', updateStart);
            form.end.addEventListener('input', updateEnd);
            form.end.addEventListener('change', updateEnd);

            const errEl = dialog.querySelector('.gc-dlg-err');
            const setBusy = (busy) => {
                form.querySelectorAll('input, select, textarea, button').forEach((el) => { el.disabled = busy; });
            };

            dialog.querySelector('[data-action="cancel"]').addEventListener('click', () => dialog.close('cancel'));
            dialog.addEventListener('close', () => { dialog.returnValue = ''; }, { once: true });

            dialog.querySelector('[data-action="delete"]').addEventListener('click', async () => {
                setBusy(true);
                errEl.hidden = true;
                try {
                    await this._provider.deleteEvent(event.id, this._calendarId);
                    this._events = this._events.filter((e) => e.id !== event.id);
                    this._editingEventId = null;
                    dialog.close('deleted');
                    this._render();
                } catch (err) {
                    errEl.textContent = err.message;
                    errEl.hidden = false;
                    setBusy(false);
                }
            });

            form.addEventListener('submit', async (e) => {
                e.preventDefault();
                setBusy(true);
                errEl.hidden = true;
                try {
                    const patch = {
                        summary: form.summary.value.trim(),
                        location: form.location.value,
                        description: form.description.value
                    };
                    if (form.start.value) patch.start = new Date(form.start.value).toISOString();
                    if (form.end.value) patch.end = new Date(form.end.value).toISOString();
                    if (form.colorId.value) patch.colorId = form.colorId.value;
                    if (form.attendees.value.trim()) {
                        patch.attendees = form.attendees.value.split(',').map((s) => s.trim()).filter(Boolean);
                    }
                    if (isDraft) {
                        const created = await this._provider.newEvent(patch, this._calendarId);
                        this._events.push(created);
                        this._draftEvent = null;
                        this._editingEventId = null;
                        dialog.close('saved');
                        await this._revealAndScrollToEvent(created);
                    } else {
                        const updated = await this._provider.updateEvent(event.id, patch, this._calendarId);
                        const idx = this._events.findIndex((ev) => ev.id === event.id);
                        if (idx !== -1) this._events[idx] = { ...this._events[idx], ...updated };
                        this._editingEventId = null;
                        dialog.close('saved');
                        this._render();
                    }
                } catch (err) {
                    errEl.textContent = err.message;
                    errEl.hidden = false;
                    setBusy(false);
                }
            });

            dialog.showModal();
        }

        _attachDraftSlotHandlers(grid) {
            if (!this._provider?.newEvent) return;
            const draftSlots = 1; // 15-minute default timebox
            let previewEl = null;
            let isDragging = false;

            const ensurePreview = () => {
                if (!previewEl) {
                    previewEl = document.createElement('div');
                    previewEl.className = 'gc-draft-preview';
                }
                return previewEl;
            };

            const removePreview = () => {
                if (previewEl?.parentNode) previewEl.parentNode.removeChild(previewEl);
                previewEl = null;
            };

            const slotFromY = (col, clientY) => {
                const rect = col.getBoundingClientRect();
                return this._visibleStartSlot(Math.min(96 - draftSlots, this._slotAtY(clientY - rect.top)));
            };

            const formatSlotLabel = (dayKey, slot) => {
                const [y, m, d] = dayKey.split('-').map(Number);
                const start = new Date(y, m - 1, d, 0, slot * 15, 0, 0);
                const end = new Date(start.getTime() + draftSlots * 15 * 60 * 1000);
                const fmt = (dt) => dt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
                return `${fmt(start)} – ${fmt(end)}`;
            };

            const positionPreview = (col, slot, active = false) => {
                const el = ensurePreview();
                el.classList.toggle('gc-draft-active', active);
                el.style.top = `${this._slotTop(slot)}px`;
                el.style.height = `${this._slotTop(slot + draftSlots) - this._slotTop(slot) - 2}px`;
                el.textContent = formatSlotLabel(col.dataset.day, slot);
                if (el.parentNode !== col) col.appendChild(el);
            };

            grid.addEventListener('pointermove', (e) => {
                if (isDragging || e.pointerType !== 'mouse' || this._editingEventId === DRAFT_EVENT_ID) return;
                if (e.target.closest('.gc-event')) {
                    removePreview();
                    return;
                }
                const col = e.target.closest('.gc-day-col');
                if (!col) {
                    removePreview();
                    return;
                }
                positionPreview(col, slotFromY(col, e.clientY), false);
            });

            grid.addEventListener('pointerleave', () => {
                if (!isDragging) removePreview();
            });

            grid.addEventListener('pointerdown', (e) => {
                if (e.button !== 0 || e.target.closest('.gc-event')) return;
                if (this._editingEventId === DRAFT_EVENT_ID) {
                    this._editingEventId = null;
                    this._draftEvent = null;
                    this._render();
                    return;
                }
                const startCol = e.target.closest('.gc-day-col');
                if (!startCol) return;

                isDragging = true;
                let targetCol = startCol;
                let currentSlot = slotFromY(targetCol, e.clientY);
                const cols = [...grid.querySelectorAll('.gc-day-col')];
                positionPreview(targetCol, currentSlot, true);

                const onMove = (ev) => {
                    if (this._mode === 'week') {
                        const hoveredCol = cols.find((c) => {
                            const r = c.getBoundingClientRect();
                            return ev.clientX >= r.left && ev.clientX <= r.right;
                        });
                        if (hoveredCol) targetCol = hoveredCol;
                    }
                    currentSlot = slotFromY(targetCol, ev.clientY);
                    positionPreview(targetCol, currentSlot, true);
                };

                const finish = (cancelled = false) => {
                    window.removeEventListener('pointermove', onMove);
                    window.removeEventListener('pointerup', onUp);
                    window.removeEventListener('pointercancel', onCancel);
                    isDragging = false;
                    removePreview();
                    if (cancelled) return;

                    const [y, m, d] = targetCol.dataset.day.split('-').map(Number);
                    const start = new Date(y, m - 1, d, 0, currentSlot * 15, 0, 0);
                    const end = new Date(start.getTime() + draftSlots * 15 * 60 * 1000);
                    const draft = {
                        id: DRAFT_EVENT_ID,
                        _isDraft: true,
                        summary: '',
                        start: { dateTime: start.toISOString() },
                        end: { dateTime: end.toISOString() }
                    };

                    if (this._mode === 'day') {
                        this._draftEvent = draft;
                        this._editingEventId = DRAFT_EVENT_ID;
                        this._render();
                    } else {
                        this._draftEvent = null;
                        this._openMoreDialog(draft);
                    }
                };

                const onUp = () => finish(false);
                const onCancel = () => finish(true);

                window.addEventListener('pointermove', onMove);
                window.addEventListener('pointerup', onUp);
                window.addEventListener('pointercancel', onCancel);
            });
        }

        _renderCalBox() {
            const base = this._calBoxMonth || new Date(this._date.getFullYear(), this._date.getMonth(), 1);
            const activeMonth = base.getMonth();
            const activeYear = base.getFullYear();
            const monthLabel = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' }).format(base);

            const firstOfMonth = new Date(activeYear, activeMonth, 1);
            const gridStart = new Date(firstOfMonth);
            gridStart.setDate(1 - firstOfMonth.getDay());

            const todayKey = localDateKey(new Date());
            const selectedKey = localDateKey(this._date);

            const rows = [];
            for (let w = 0; w < 6; w++) {
                const weekStart = new Date(gridStart);
                weekStart.setDate(gridStart.getDate() + w * 7);
                const thursday = new Date(weekStart);
                thursday.setDate(weekStart.getDate() + 4);
                const weekNum = isoWeekNumber(thursday);
                const weekKey = localDateKey(weekStart);

                let cells = `<button type="button" class="gc-cb-week" data-cb-week="${weekKey}" title="Open week #${weekNum}">#${weekNum}</button>`;
                for (let d = 0; d < 7; d++) {
                    const day = new Date(weekStart);
                    day.setDate(weekStart.getDate() + d);
                    const key = localDateKey(day);
                    const inMonth = day.getMonth() === activeMonth;
                    cells += `<button type="button" class="gc-cb-day${inMonth ? ' gc-cb-in' : ' gc-cb-out'}${key === todayKey ? ' gc-cb-today' : ''}${key === selectedKey ? ' gc-cb-selected' : ''}" data-cb-day="${key}">${day.getDate()}</button>`;
                }
                rows.push(cells);
            }

            return `
                <div class="gc-calbox" part="calbox" role="region" aria-label="Calendar month picker">
                    <div class="gc-cb-head">
                        <span class="gc-cb-title">${monthLabel}</span>
                        <div class="gc-cb-nav">
                            <button type="button" data-cb-month="-1" aria-label="Previous month">&lsaquo;</button>
                            <button type="button" data-cb-month="1" aria-label="Next month">&rsaquo;</button>
                        </div>
                    </div>
                    <div class="gc-cb-grid">
                        <span class="gc-cb-corner"></span>
                        <span class="gc-cb-dow">S</span><span class="gc-cb-dow">M</span><span class="gc-cb-dow">T</span><span class="gc-cb-dow">W</span><span class="gc-cb-dow">T</span><span class="gc-cb-dow">F</span><span class="gc-cb-dow">S</span>
                        ${rows.join('')}
                    </div>
                </div>
            `;
        }

        _render() {
            const { days } = this._rangeBounds();
            const headerLabel = this._mode === 'day'
                ? formatDayHeader(days[0])
                : formatWeekHeader(days[0], days[6]);

            const root = this.shadowRoot;
            const localEvents = this._localEvents();
            const prevScrollTop = root.querySelector('.gc-scroll')?.scrollTop;
            root.innerHTML = `
                <style>
                    /* Theme presets only feed fallbacks, so --calendar-* set on the element or any ancestor always wins. */
                    :host([theme="taskimatic"]) {
                        --gc-theme-base: #fffdf7; --gc-theme-text: #18242b; --gc-theme-line: #cfc8b8;
                        --gc-theme-accent: #315f91; --gc-theme-muted: #697177; --gc-theme-now: #18242b;
                        --gc-theme-font: Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
                        --gc-theme-backdrop: rgb(24 36 43 / 0.45);
                    }
                    :host([theme="mentic"]) {
                        --gc-theme-base: var(--panel-bg, #13151b); --gc-theme-text: var(--text-main, #f0f3f8);
                        --gc-theme-line: var(--border-color, #2b303d); --gc-theme-accent: var(--accent-blue, #4f8cff);
                        --gc-theme-surface: var(--panel-bg-subtle, #191c24); --gc-theme-muted: var(--text-muted, #9aa3b4);
                        --gc-theme-now: var(--accent-rose, #ef4444); --gc-theme-danger: #fca5a5;
                        --gc-theme-danger-surface: rgb(239 68 68 / 0.14); --gc-theme-backdrop: rgb(0 0 0 / 0.65);
                        --gc-theme-radius: var(--radius-md, 10px); --gc-theme-scheme: dark; --gc-theme-local-mix: 35%;
                        --gc-theme-font: inherit;
                    }
                    :host {
                        --gc-base: var(--calendar-base-color, var(--gc-theme-base, #fff));
                        --gc-text: var(--calendar-text-color, var(--gc-theme-text, #111827));
                        --gc-line: var(--calendar-line-color, var(--gc-theme-line, #e5e7eb));
                        --gc-accent: var(--calendar-accent-color, var(--gc-theme-accent, #2563eb));
                        --gc-surface: var(--calendar-surface-color, var(--gc-theme-surface, color-mix(in srgb, var(--gc-base) 94%, var(--gc-text))));
                        --gc-muted: var(--calendar-muted-color, var(--gc-theme-muted, color-mix(in srgb, var(--gc-text) 65%, var(--gc-base))));
                        --gc-now: var(--calendar-now-color, var(--gc-theme-now, #000));
                        --gc-danger: var(--calendar-danger-color, var(--gc-theme-danger, #b91c1c));
                        --gc-danger-surface: var(--calendar-danger-surface, var(--gc-theme-danger-surface, #fef2f2));
                        --gc-backdrop: var(--calendar-backdrop, var(--gc-theme-backdrop, rgb(15 23 42 / 0.55)));
                        --gc-local-mix: var(--calendar-local-mix, var(--gc-theme-local-mix, 55%));
                    }
                    :host { display: block; color-scheme: var(--calendar-color-scheme, var(--gc-theme-scheme, light)); font-family: var(--calendar-font-family, var(--gc-theme-font, system-ui, -apple-system, sans-serif)); color: var(--gc-text); background: var(--gc-base); border: 1px solid var(--gc-line); border-radius: var(--calendar-radius, var(--gc-theme-radius, 0.75rem)); overflow: hidden; }
                    :host([hidden]) { display: none; }
                    :host([fill-height]) { display: flex; flex-direction: column; height: 100%; min-height: 0; box-sizing: border-box; }
                    :host([fill-height]) .gc-scroll { flex: 1 1 0; min-height: 0; max-height: none; }
                    :host([fill-height]) .gc-toolbar, :host([fill-height]) .gc-calbox,
                    :host([fill-height]) .gc-all-day, :host([fill-height]) .gc-error { flex-shrink: 0; }
                    .gc-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; padding: 0.75rem 1rem; border-bottom: 1px solid var(--gc-line); background: var(--gc-surface, #f9fafb); flex-wrap: wrap; }
                    .gc-heading-btn { margin: 0; font: inherit; font-size: 1rem; font-weight: 600; background: none; border: none; padding: 0.15rem 0.4rem; border-radius: 0.375rem; cursor: pointer; color: var(--gc-text); text-align: left; }
                    .gc-heading-btn:hover { background: var(--gc-line); }
                    .gc-calbox { padding: 0.75rem 1rem; border-bottom: 1px solid var(--gc-line); background: var(--gc-surface, #f8fafc); }
                    .gc-cb-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 0.5rem; }
                    .gc-cb-title { font-size: 0.875rem; font-weight: 600; color: var(--gc-text); }
                    .gc-cb-nav { display: flex; gap: 0.25rem; }
                    .gc-cb-nav button { font: inherit; font-size: 0.85rem; width: 1.75rem; height: 1.75rem; border: 1px solid var(--gc-line); background: var(--gc-base); border-radius: 0.375rem; cursor: pointer; color: var(--gc-text); }
                    .gc-cb-nav button:hover { background: var(--gc-surface, #f3f4f6); }
                    .gc-cb-grid { display: grid; grid-template-columns: 2.5rem repeat(7, minmax(0, 1fr)); gap: 0.2rem; align-items: center; text-align: center; }
                    .gc-cb-dow { font-size: 0.7rem; font-weight: 600; color: var(--gc-muted, #6b7280); padding: 0.2rem 0; }
                    .gc-cb-week { font: inherit; font-size: 0.7rem; font-weight: 600; color: var(--gc-muted, #6b7280); background: var(--gc-line); border: none; border-radius: 0.25rem; padding: 0.25rem 0.2rem; cursor: pointer; }
                    .gc-cb-week:hover { background: var(--gc-accent); color: var(--gc-base); }
                    .gc-cb-day { font: inherit; font-size: 0.78rem; background: none; border: 1px solid transparent; border-radius: 0.3rem; padding: 0.25rem 0; cursor: pointer; }
                    .gc-cb-in { font-weight: 700; color: var(--gc-text); }
                    .gc-cb-out { font-weight: 400; color: var(--gc-muted, #9ca3af); }
                    .gc-cb-day:hover { background: var(--gc-line); }
                    .gc-cb-today { border-color: var(--gc-accent); color: var(--gc-accent); }
                    .gc-cb-selected { background: var(--gc-accent) !important; color: var(--gc-base) !important; }
                    .gc-controls { display: flex; gap: 0.35rem; align-items: center; flex-wrap: wrap; }
                    .gc-controls label { font-size: 0.75rem; color: var(--gc-muted); display: flex; gap: 0.3rem; align-items: center; }
                    .gc-controls select { font: inherit; font-size: 0.75rem; color: var(--gc-text); background: var(--gc-base); border: 1px solid var(--gc-line); border-radius: 0.375rem; padding: 0.25rem; }
                    .gc-controls button { font: inherit; font-size: 0.75rem; font-weight: 500; padding: 0.35rem 0.65rem; border: 1px solid var(--gc-line); background: var(--gc-base); border-radius: 0.375rem; cursor: pointer; color: var(--gc-text); }
                    .gc-controls button:hover { background: var(--gc-surface, #f3f4f6); }
                    .gc-controls button[data-active="true"] { background: var(--gc-accent); color: var(--gc-base); border-color: var(--gc-accent); }
                    .gc-error { padding: 0.5rem 1rem; background: var(--gc-danger-surface); color: var(--gc-danger); font-size: 0.8rem; border-bottom: 1px solid color-mix(in srgb, var(--gc-danger) 30%, transparent); }
                    .gc-col-headers { display: grid; grid-template-columns: 3.75rem repeat(${days.length}, minmax(0, 1fr)); position: sticky; top: 0; z-index: 40; border-bottom: 1px solid var(--gc-line); background: var(--gc-base); }
                    .gc-col-head { font: inherit; padding: 0.4rem 0.5rem; text-align: center; font-size: 0.75rem; font-weight: 600; color: var(--gc-text); border: none; border-left: 1px solid var(--gc-surface, #f3f4f6); background: transparent; cursor: pointer; }
                    .gc-col-head:hover { background: var(--gc-surface, #f3f4f6); }
                    .gc-col-head[data-today="true"] { color: var(--gc-accent); background: var(--gc-surface, #eff6ff); }
                    .gc-scroll { max-height: var(--calendar-max-height, 460px); overflow-y: auto; position: relative; scrollbar-gutter: stable; }
                    .gc-grid { display: grid; grid-template-columns: 3.75rem repeat(${days.length}, minmax(0, 1fr)); position: relative; height: ${this._slotTop(96)}px; }
                    .gc-times { position: relative; border-right: 1px solid var(--gc-line); background: var(--gc-surface, #fafafa); }
                    .gc-hour-label { position: absolute; right: 0.4rem; font-size: 0.68rem; color: var(--gc-muted, #6b7280); transform: translateY(-50%); }
                    .gc-day-col { position: relative; border-left: 1px solid var(--gc-line);  }
                    .gc-now-line { position: absolute; left: 0; right: 0; border-top: 2px solid var(--gc-now); pointer-events: none; z-index: 36; }
                    .gc-now-line[hidden] { display: none; }
                    .gc-slot-line { position: absolute; left: 0; right: 0; border-top: 1px solid color-mix(in srgb, var(--gc-line) 50%, transparent); pointer-events: none; }
                    .gc-slot-line[data-hour="true"] { border-color: var(--gc-line); }
                    .gc-day-col[data-today="true"] { background-color: var(--gc-surface, #f3f4f6); }
                    .gc-event { position: absolute; border-radius: 0.3rem; padding: 0.15rem 0.45rem 0.15rem 0.35rem; font-size: 0.72rem; line-height: 1.2; overflow: hidden; cursor: grab; box-sizing: border-box; box-shadow: 0 1px 2px rgb(0 0 0 / 0.12); display: flex; gap: 0.3rem; align-items: baseline; user-select: none; touch-action: none; }
                    .gc-local-event { cursor: default; touch-action: auto; border: 1px solid var(--gc-line); }
                    .gc-task-event { cursor: pointer; }
                    .gc-task-event:focus-visible { outline: 2px solid var(--gc-accent); outline-offset: 1px; z-index: 35; }
                    .gc-all-day { display: flex; flex-wrap: wrap; gap: 6px; padding: 6px; font-size: 12px; }
                    .gc-all-day span { padding: 4px 8px; background: var(--gc-surface, #eff6ff); border-radius: 4px; }
                    .gc-event-dragging { opacity: 0.85; cursor: grabbing; z-index: 30; box-shadow: 0 10px 18px rgb(0 0 0 / 0.22); }
                    .gc-event-saving { opacity: 0.55; pointer-events: none; filter: grayscale(0.3); }
                    .gc-event-draft { border: 1px dashed var(--gc-muted, #6b7280); }
                    .gc-draft-preview { position: absolute; left: 2px; right: 2px; border-radius: 0.3rem; background: color-mix(in srgb, var(--gc-muted) 35%, transparent); border: 1px dashed var(--gc-muted, #6b7280); color: var(--gc-text); font-size: 0.7rem; font-weight: 500; padding: 0.15rem 0.35rem; box-sizing: border-box; pointer-events: none; z-index: 10; display: flex; align-items: center; }
                    .gc-draft-preview.gc-draft-active { background: color-mix(in srgb, var(--gc-muted) 55%, transparent); border-style: solid; z-index: 25; }
                    .gc-resize-handle { position: absolute; right: 2px; bottom: 2px; width: 10px; height: 10px; cursor: ns-resize; border-right: 2px solid currentColor; border-bottom: 2px solid currentColor; opacity: 0.65; border-radius: 1px; }
                    .gc-resize-handle:hover { opacity: 1; }
                    .gc-event-title { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
                    .gc-event-time { font-size: 0.65rem; opacity: 0.85; white-space: nowrap; }
                    .gc-event-editing { padding: 0.35rem; box-shadow: 0 8px 16px rgb(0 0 0 / 0.2); }
                    .gc-edit-form { display: flex; flex-direction: column; gap: 0.25rem; width: 100%; }
                    .gc-edit-form input, .gc-edit-form select { font: inherit; font-size: 0.75rem; padding: 0.2rem 0.3rem; border-radius: 0.25rem; border: 1px solid var(--gc-line); color: var(--gc-text); background: var(--gc-base); }
                    .gc-color-picker { display: flex; flex-wrap: wrap; gap: 8px; min-width: 0; margin: 0; padding: 6px; border: 0; }
                    .gc-color-swatch { display: grid; place-items: center; flex: 0 0 24px; width: 24px; height: 24px; padding: 0; border: 1px solid rgb(0 0 0 / 0.2); border-radius: 50%; cursor: pointer; color: var(--gc-base); font-size: 16px; font-weight: 700; text-shadow: 0 1px 3px var(--gc-text); }
                    .gc-color-swatch[aria-pressed="true"] { outline: 2px solid var(--gc-text); outline-offset: 2px; }
                    .gc-color-swatch:focus-visible { outline: 3px solid var(--gc-base); outline-offset: 2px; box-shadow: 0 0 0 5px var(--gc-text); }
                    .gc-color-swatch:disabled { cursor: default; opacity: 0.6; }
                    .gc-edit-actions { display: flex; gap: 0.25rem; }
                    .gc-edit-row { display: flex; flex-wrap: wrap; align-items: center; gap: 0.25rem 0.5rem; }
                    .gc-edit-row .gc-color-picker { padding: 4px; }
                    .gc-edit-time { font-size: 0.7rem; opacity: 0.85; font-variant-numeric: tabular-nums; }
                    .gc-event-editing .gc-resize-handle { width: 14px; height: 14px; }
                    .gc-event-editing { padding-bottom: 1.1rem; }
                    .gc-event-resizing { cursor: ns-resize; }
                    .gc-edit-actions button { font: inherit; font-size: 0.7rem; padding: 0.2rem 0.45rem; border-radius: 0.25rem; border: 1px solid var(--gc-line); cursor: pointer; background: var(--gc-base); color: var(--gc-text); }
                    .gc-edit-actions button[type="submit"] { background: var(--gc-text); color: var(--gc-base); border-color: var(--gc-text); }
                    dialog.gc-more-dialog { border: 1px solid var(--gc-line); border-radius: 0.75rem; padding: 0; width: min(32rem, calc(100vw - 2rem)); box-shadow: 0 20px 25px -5px rgb(0 0 0 / 0.18); font-family: inherit; color: var(--gc-text); background: var(--gc-base); }
                    dialog.gc-more-dialog:modal { overscroll-behavior: contain; }
                    dialog.gc-more-dialog::backdrop { background: var(--gc-backdrop); overflow: hidden; overscroll-behavior: contain; }
                    .gc-dlg-head { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; padding: 0.85rem 1rem; border-bottom: 1px solid var(--gc-surface, #f3f4f6); }
                    .gc-dlg-head h4 { margin: 0; font-size: 0.95rem; font-weight: 600; }
                    .gc-dlg-ext { font-size: 0.75rem; color: var(--gc-accent); text-decoration: none; font-weight: 500; }
                    .gc-dlg-ext:hover { text-decoration: underline; }
                    .gc-dlg-form { display: flex; flex-direction: column; gap: 0.65rem; padding: 1rem; font-size: 0.8rem; }
                    .gc-dlg-form label { display: flex; flex-direction: column; gap: 0.2rem; font-weight: 500; color: var(--gc-text); }
                    .gc-dlg-form input, .gc-dlg-form select, .gc-dlg-form textarea { font: inherit; padding: 0.4rem 0.5rem; border: 1px solid var(--gc-line); border-radius: 0.375rem; color: var(--gc-text); background: var(--gc-base); }
                    .gc-dlg-row { display: grid; grid-template-columns: 1fr 1fr; gap: 0.65rem; }
                    .gc-dlg-err { color: var(--gc-danger); background: var(--gc-danger-surface); border: 1px solid color-mix(in srgb, var(--gc-danger) 30%, transparent); border-radius: 0.375rem; padding: 0.4rem 0.6rem; font-size: 0.78rem; }
                    .gc-dlg-actions { display: flex; align-items: center; gap: 0.5rem; padding-top: 0.35rem; }
                    .gc-dlg-spacer { flex: 1; }
                    .gc-dlg-actions button { font: inherit; font-size: 0.8rem; font-weight: 500; padding: 0.45rem 0.85rem; border-radius: 0.375rem; border: 1px solid var(--gc-line); background: var(--gc-base); color: var(--gc-text); cursor: pointer; }
                    .gc-dlg-save { background: var(--gc-accent) !important; color: var(--gc-base) !important; border-color: var(--gc-accent) !important; }
                    .gc-dlg-delete { background: var(--gc-danger-surface) !important; color: var(--gc-danger) !important; border-color: color-mix(in srgb, var(--gc-danger) 30%, transparent) !important; }
                </style>
                <div class="gc-toolbar" part="toolbar">
                    <button type="button" class="gc-heading-btn" part="heading" data-toggle-calbox="true" title="Toggle month picker">${headerLabel}${this._loading ? ' (Loading...)' : ''} &#9662;</button>
                    <div class="gc-controls" part="controls">
                        ${this._provider?.sources?.length > 1 ? '<label>New events <select class="gc-create-source" aria-label="Calendar for new events"></select></label>' : ''}
                        <button type="button" part="button" data-nav="-1">&lsaquo; Prev</button>
                        <button type="button" part="button" data-nav="today">Now</button>
                        <button type="button" part="button" data-nav="1">Next &rsaquo;</button>
                        <button type="button" part="button" data-mode="day" data-active="${this._mode === 'day'}">Day</button>
                        <button type="button" part="button" data-mode="week" data-active="${this._mode === 'week'}">Week</button>
                    </div>
                </div>
                ${this._showCalBox ? this._renderCalBox() : ''}
                ${this._error ? `<div class="gc-error" role="alert"></div>` : ''}
                <div class="gc-all-day" aria-label="All day events" hidden></div>
                <div class="gc-scroll">
                ${this._mode === 'week' ? `<div class="gc-col-headers"><div></div>${days.map((d) => {
                    const key = localDateKey(d);
                    const isToday = key === localDateKey(new Date());
                    const label = `${new Intl.DateTimeFormat('en-US', { weekday: 'short' }).format(d)} · ${ordinalDay(d.getDate())}`;
                    return `<button type="button" class="gc-col-head" part="column-header" data-today="${isToday}" data-col-day="${key}" title="Open Day view">${label}</button>`;
                }).join('')}</div>` : ''}
                    <div class="gc-grid" part="grid">
                        <div class="gc-times" part="times"></div>
                    </div>
                </div>
            `;

            const sourceSelect = root.querySelector('.gc-create-source');
            if (sourceSelect) {
                for (const source of this._provider.sources) {
                    const option = document.createElement('option');
                    option.value = source;
                    option.textContent = this._provider.sourceLabels?.[source] || source;
                    option.selected = source === this._provider.createSource;
                    sourceSelect.appendChild(option);
                }
                sourceSelect.addEventListener('change', () => { this._provider.createSource = sourceSelect.value; });
            }
            if (this._error) {
                root.querySelector('.gc-error').textContent = this._error;
            }

            const allDay = root.querySelector('.gc-all-day');
            for (const event of this._events.filter(event => event.start?.date && event.start.date <= localDateKey(days.at(-1)) && (event.end?.date || event.start.date) > localDateKey(days[0]))) {
                const label = document.createElement('span');
                label.textContent = `${event.summary || '(Untitled)'} · All day${event._source ? ` · ${event._source}` : ''}`;
                allDay.appendChild(label);
                allDay.hidden = false;
            }
            const timesCol = root.querySelector('.gc-times');
            for (let h = 0; h < 24; h++) {
                if (!this._isVisibleSlot(h * 4)) continue;
                const lbl = document.createElement('span');
                lbl.className = 'gc-hour-label';
                lbl.dataset.slot = h * 4;
                lbl.style.top = `${this._slotTop(h * 4) || 8}px`;
                lbl.textContent = h === 0 ? '12 AM' : h < 12 ? `${h} AM` : h === 12 ? '12 PM' : `${h - 12} PM`;
                timesCol.appendChild(lbl);
            }

            const grid = root.querySelector('.gc-grid');
            for (const day of days) {
                const key = localDateKey(day);
                const col = document.createElement('div');
                col.className = 'gc-day-col';
                col.setAttribute('part', 'day-column');
                col.dataset.day = key;
                col.dataset.today = this._mode === 'week' && key === localDateKey(new Date());
                for (let slot = 0; slot < 96; slot++) {
                    if (!this._isVisibleSlot(slot)) continue;
                    const line = document.createElement('div');
                    line.className = 'gc-slot-line';
                    line.dataset.slot = slot;
                    line.dataset.hour = slot % 4 === 0;
                    col.appendChild(line);
                }
                const nowLine = document.createElement('div');
                nowLine.className = 'gc-now-line';
                nowLine.setAttribute('aria-hidden', 'true');
                col.appendChild(nowLine);
                const dayTimed = [...this._events, ...localEvents].filter((ev) => ev.start?.dateTime && localDateKey(new Date(ev.start.dateTime)) === key);
                if (this._draftEvent && localDateKey(new Date(this._draftEvent.start.dateTime)) === key) {
                    dayTimed.push(this._draftEvent);
                }
                for (const item of layoutOverlappingSlots(dayTimed, item => this._visibleSlotCount(item.startSlot, item.endSlot) > 0)) {
                    col.appendChild(this._renderEventBox(item));
                }
                grid.appendChild(col);
            }
            this._layoutTimeGrid();
            this._updateNowLine();
            this._attachDraftSlotHandlers(grid);

            root.querySelector('[data-toggle-calbox]')?.addEventListener('click', () => {
                this._showCalBox = !this._showCalBox;
                if (this._showCalBox) {
                    this._calBoxMonth = new Date(this._date.getFullYear(), this._date.getMonth(), 1);
                }
                this._render();
            });
            root.querySelectorAll('[data-cb-month]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    const cur = this._calBoxMonth || new Date(this._date.getFullYear(), this._date.getMonth(), 1);
                    this._calBoxMonth = new Date(cur.getFullYear(), cur.getMonth() + Number(btn.dataset.cbMonth), 1);
                    this._render();
                });
            });
            root.querySelectorAll('[data-cb-day]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    this._showCalBox = false;
                    this._mode = 'day';
                    this.date = btn.dataset.cbDay;
                });
            });
            root.querySelectorAll('[data-cb-week]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    this._showCalBox = false;
                    this._mode = 'week';
                    this.date = btn.dataset.cbWeek;
                });
            });
            root.querySelectorAll('[data-col-day]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    this._mode = 'day';
                    this.date = btn.dataset.colDay;
                });
            });
            root.querySelectorAll('[data-nav]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    const v = btn.dataset.nav;
                    if (v === 'today') {
                        this.scrollToNow();
                    } else this._shift(Number(v));
                });
            });
            root.querySelectorAll('[data-mode]').forEach((btn) => {
                btn.addEventListener('click', () => { this.mode = btn.dataset.mode; });
            });
            if (Number.isFinite(prevScrollTop) && prevScrollTop > 0) {
                const scroller = root.querySelector('.gc-scroll');
                if (scroller) scroller.scrollTop = prevScrollTop;
            }
            if (!this._hasInitialScroll) this._scrollToCurrentTime();
        }
    }

    customElements.define('calendar-ui', CalendarUIElement);
}

export const Calendar = Object.freeze({
    connect(tools, { mode = 'day', date = new Date(), calendarId = 'primary', sleepRange = '0:00-6:00' } = {}) {
        if (typeof document === 'undefined' || typeof customElements === 'undefined') {
            throw new Error('Calendar.connect() requires a browser DOM environment.');
        }
        defineCalendarUIElement();
        const el = document.createElement('calendar-ui');
        el.sleepRange = sleepRange;
        el.provider = tools;
        el.mode = mode === 'week' ? 'week' : 'day';
        el.calendarId = calendarId;
        el.date = date;
        return el;
    }
});

if (typeof globalThis !== 'undefined') {
    globalThis.Calendar = Calendar;
}

// Importing the module is enough to use <calendar-ui> in markup.
defineCalendarUIElement();

export { defineCalendarUIElement, createLocalCalendarProvider };
export default Calendar;
