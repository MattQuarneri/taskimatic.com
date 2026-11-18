/**
 * <beta-bug> — beta feedback, error-capture and in-context poll widget.
 *
 * - A draggable "Feedback" tab that snaps to the nearest screen edge and opens a feedback popover.
 * - Automatically captures console.error, uncaught errors and unhandled promise rejections.
 *   When one is captured, the tab switches to a red "Beta Bug" alert with a count, and the popover
 *   shows the captured error with "Don't Report" / "Report It" actions.
 * - Hosts can push an activity trail with `element.log({...})`; it is sent along with every report.
 * - Polls: given a poll file (see `polls` attribute), questions are asked when a matching URL is
 *   viewed or a named event is triggered. The tab turns pink and reads "Question"; depending on the
 *   rule's `attention` it flaps for attention or opens the question straight away.
 *
 * Attributes:
 *   endpoint  URL to POST reports and poll answers to (default "/bugreport"). Payloads carry
 *             `kind: "report"` or `kind: "poll"`.
 *   mock      If present, payloads are logged to the console instead of POSTed.
 *   edge      Initial edge: right (default) | left | top | bottom.
 *   polls     URL of a poll file, e.g. "./poll.betabug.json".
 *   hide-until-needed
 *             If present, the tab stays hidden until it has something to say: a captured error,
 *             a pending poll question, or the popover being opened (automatically or via open()).
 *             It hides again once the error is reported/dismissed and the questions are
 *             answered or snoozed.
 *
 * Poll file — a JSON array of rules:
 *   [{ "url": "monytyme.html#/app/cards/details",          // page to ask on, and/or…
 *      "event": "newRecord",                               // …event to ask on (see trigger())
 *      "polls": [{ "p": "T1", "q": "Do you track transactions?",
 *                  "a": ["Yes", "Maybe", "{free_text}"] }],
 *      "attention": "wave" }]
 *
 *   url        Matched against the current page. The part before "#" must match the end of the
 *              path ("monytyme.html" matches "/app/monytyme.html"; omit it to match any page).
 *              The part after "#" must match the hash route exactly (query and trailing slash
 *              ignored). "*" is a wildcard in either part: "#/app/cards/*".
 *   event      Name passed to trigger(). With `url` as well, the event only counts on that page.
 *   polls      p = stable poll id (answers are remembered per id), q = question,
 *              a = answer choices; "{free_text}" adds a free-text answer box.
 *   attention  "wave" (default): pink tab flaps until the user opens it.
 *              "show": open the question immediately, every time it's triggered.
 *              "show_at_first_view": open immediately the first time on this browser, then wave.
 *
 *   An answered poll is never asked again on this browser. "Not now" snoozes the pending
 *   questions for the rest of the browser session.
 *
 * Public API:
 *   log(data)              Add an activity event (rolling buffer of 50).
 *   captureError(errOrMsg) Manually record an error (rolling buffer of 20).
 *   trigger(name, data)    Fire a poll event, e.g. trigger('newRecord'). Code that has no reference
 *                          to the element can instead dispatch on document:
 *                          new CustomEvent('beta-bug-trigger', { detail: 'newRecord' })
 *                          (or detail: { event: 'newRecord', data }).
 *   setPolls(rules)        Provide poll rules directly instead of via the `polls` attribute.
 *   loadPolls(url)         Fetch and apply a poll file.
 *   resetPolls()           Forget answered/seen/snoozed polls on this browser (handy for testing).
 *   open(mode) / close()   Show or hide the popover; mode = 'feedback' | 'alert' | 'question'.
 *   shouldCapture(message) Override to filter which console errors are captured.
 *
 * Events (bubbling, composed):
 *   beta-bug-sent    detail: payload — report or poll answer delivered.
 *   beta-bug-failed  detail: { payload, error } — delivery failed.
 */

const MAX_ERRORS = 20;
const MAX_EVENTS = 50;
const EDGES = ['right', 'left', 'top', 'bottom'];
const FREE_TEXT = '{free_text}';
const STORE = { answered: 'beta_polls_answered', seen: 'beta_polls_seen', snoozed: 'beta_polls_snoozed' };

const BUG_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20,8h-2.81c-0.45-1.73-1.48-3.22-2.9-4.22L15.71,2.4l-1.42-1.42L12.59,2.7C12.01,2.58,11.41,2.5,10.8,2.5 c-0.61,0-1.21,0.08-1.79,0.2L7.3,1l-1.42,1.42l1.42,1.38C5.87,4.78,4.85,6.27,4.4,8H1.6v2h2.2c-0.07,0.49-0.12,0.99-0.12,1.5 c0,0.51,0.05,1.01,0.12,1.5H1.6v2h2.81c0.45,1.73,1.48,3.22,2.9,4.22L5.89,20.6l1.42,1.42l1.7-1.7c0.58,0.12,1.18,0.2,1.79,0.2 c0.61,0,1.21-0.08,1.79-0.2l1.7,1.7l1.42-1.42l-1.42-1.38c1.41-0.99,2.44-2.48,2.9-4.22h2.81v-2h-2.2c0.07-0.49,0.12-0.99,0.12-1.5 c0-0.51-0.05-1.01-0.12-1.5h2.2V8z M10.8,16.5c-2.76,0-5-2.24-5-5s2.24-5,5-5s5,2.24,5,5S13.56,16.5,10.8,16.5z"/></svg>';
const CHECK_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/></svg>';

const stringify = (arg) => {
    if (arg instanceof Error) return arg.stack || `${arg.name}: ${arg.message}`;
    if (typeof arg === 'object' && arg !== null) {
        try { return JSON.stringify(arg); } catch { return String(arg); }
    }
    return String(arg);
};

/**
 * Visible viewport size, excluding scrollbars. window.innerWidth/innerHeight include classic
 * (non-overlay) scrollbars, which would park the tab underneath them. Math.min guards quirks
 * mode, where documentElement.clientHeight is the whole document's height.
 */
const viewportSize = () => {
    const el = document.documentElement;
    return {
        width: Math.min(el.clientWidth || window.innerWidth, window.innerWidth),
        height: Math.min(el.clientHeight || window.innerHeight, window.innerHeight),
    };
};

// ---------- Storage helpers (storage can be unavailable, e.g. sandboxed iframes) ----------

const storageOf = (kind) => {
    try { return kind === 'local' ? window.localStorage : window.sessionStorage; } catch { return null; }
};
const readSet = (kind, key) => {
    try { return new Set(JSON.parse(storageOf(kind)?.getItem(key) || '[]')); } catch { return new Set(); }
};
const addToSet = (kind, key, values) => {
    try {
        const set = readSet(kind, key);
        [].concat(values).forEach((v) => set.add(v));
        storageOf(kind)?.setItem(key, JSON.stringify([...set]));
    } catch { /* ignore */ }
};

// ---------- Poll helpers ----------

const pollId = (poll) => String(poll.p ?? poll.id ?? poll.q);
const ruleKey = (rule) => String(rule.id ?? (rule.url ? `url:${rule.url}` : '') + (rule.event ? `|event:${rule.event}` : ''));

const globToRegex = (glob) =>
    new RegExp(`^${glob.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);

/** Does a rule's url ("page.html#/route", "#/route", "page.html") match the current location? */
function urlMatches(ruleUrl, loc = window.location) {
    const hashAt = ruleUrl.indexOf('#');
    const rulePath = (hashAt === -1 ? ruleUrl : ruleUrl.slice(0, hashAt)).split('?')[0];
    if (rulePath) {
        const pattern = rulePath.startsWith('/') ? rulePath : `*/${rulePath}`;
        if (!globToRegex(pattern).test(loc.pathname)) return false;
    }
    if (hashAt !== -1) {
        const trim = (s) => s.split('?')[0].replace(/\/+$/, '');
        const ruleHash = trim(ruleUrl.slice(hashAt + 1));
        const hash = trim(loc.hash.replace(/^#/, ''));
        if (!globToRegex(ruleHash).test(hash)) return false;
    }
    return true;
}

class BetaBug extends HTMLElement {
    static get observedAttributes() { return ['polls', 'hide-until-needed']; }

    constructor() {
        super();
        this.attachShadow({ mode: 'open' });
        this.errorBuffer = [];   // captured errors (sent with reports)
        this.eventBuffer = [];   // host-supplied activity trail (sent with reports)
        this.alertCount = 0;     // errors captured since the last report/dismiss
        this.pollRules = null;   // null until rules are loaded
        this.pendingPolls = [];  // [{ rule, poll, source: 'url'|'event', data }]
        this.earlyEvents = [];   // trigger() calls made before rules were loaded
        this.mode = 'feedback';
        this.isOpen = false;
        this.isDragging = false;
        this.sessionId = BetaBug.getOrCreateSessionId();
        this.originalConsoleError = console.error;

        this.onWindowError = (e) => this.captureError(e.error || e.message || 'Unknown error');
        this.onRejection = (e) => this.captureError(e.reason ?? 'Unhandled promise rejection');
        this.edgeRatio = 0.5;    // tab position along its edge, as a fraction of that edge's length
        this.onResize = () => {
            if (!this.edge) return; // not placed yet (ResizeObserver fires once on observe)
            const { width, height } = viewportSize();
            if (width === this.lastViewport?.width && height === this.lastViewport?.height) return;
            this.lastViewport = { width, height };
            this.snapToEdge(this.edge, this.edgeRatio * BetaBug.edgeLength(this.edge));
        };
        this.onDocPointerDown = (e) => { if (this.isOpen && !e.composedPath().includes(this)) this.close(); };
        this.onKeyDown = (e) => { if (this.isOpen && e.key === 'Escape') this.close(); };
        this.onLocationChange = () => this.checkUrl();
        this.onTriggerEvent = (e) => {
            const d = e.detail;
            this.trigger(typeof d === 'string' ? d : d?.event, d?.data);
        };
    }

    static getOrCreateSessionId() {
        const make = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2));
        try {
            let sid = sessionStorage.getItem('beta_session_id');
            if (!sid) {
                sid = make();
                sessionStorage.setItem('beta_session_id', sid);
            }
            return sid;
        } catch {
            return make(); // storage unavailable (e.g. sandboxed iframe)
        }
    }

    get endpoint() { return this.getAttribute('endpoint') || '/bugreport'; }
    get mock() { return this.hasAttribute('mock'); }

    // ---------- Lifecycle ----------

    connectedCallback() {
        this.render();
        this.setupElements();
        this.setupDragLogic();
        this.setupFormLogic();
        this.setupQuestionLogic();
        this.installCapture();
        this.installLocationHooks();

        window.addEventListener('resize', this.onResize);
        // A scrollbar appearing or disappearing (content grew/shrank) changes the usable width
        // without a window resize; the root element's box changes size, so observe that.
        if ('ResizeObserver' in window) {
            this.rootObserver = new ResizeObserver(this.onResize);
            this.rootObserver.observe(document.documentElement);
        }
        document.addEventListener('pointerdown', this.onDocPointerDown);
        document.addEventListener('keydown', this.onKeyDown);
        document.addEventListener('beta-bug-trigger', this.onTriggerEvent);

        const edge = EDGES.includes(this.getAttribute('edge')) ? this.getAttribute('edge') : 'right';
        setTimeout(() => this.snapToEdge(edge, BetaBug.edgeLength(edge) / 2), 0);

        if (this.hasAttribute('polls')) this.loadPolls(this.getAttribute('polls'));
        else if (this.pollRules) this.checkUrl();
    }

    disconnectedCallback() {
        this.uninstallCapture();
        this.uninstallLocationHooks();
        window.removeEventListener('resize', this.onResize);
        this.rootObserver?.disconnect();
        document.removeEventListener('pointerdown', this.onDocPointerDown);
        document.removeEventListener('keydown', this.onKeyDown);
        document.removeEventListener('beta-bug-trigger', this.onTriggerEvent);
    }

    attributeChangedCallback(name, oldValue, value) {
        // Initial attributes are handled in connectedCallback.
        if (name === 'polls' && this.widget && oldValue !== value) this.loadPolls(value);
        if (name === 'hide-until-needed') this.updateTabState();
    }

    // ---------- Capture ----------

    installCapture() {
        this.originalConsoleError = console.error;
        this.consoleInterceptor = (...args) => {
            this.originalConsoleError.apply(console, args);
            const message = args.map(stringify).join(' ');
            if (this.shouldCapture(message)) this.recordError(message);
        };
        console.error = this.consoleInterceptor;
        window.addEventListener('error', this.onWindowError);
        window.addEventListener('unhandledrejection', this.onRejection);
    }

    uninstallCapture() {
        // Only restore if nobody has wrapped console.error after us.
        if (console.error === this.consoleInterceptor) console.error = this.originalConsoleError;
        window.removeEventListener('error', this.onWindowError);
        window.removeEventListener('unhandledrejection', this.onRejection);
    }

    /** Override to customize which console errors trigger the alert. */
    shouldCapture(message) {
        return !message.toLowerCase().includes('favicon');
    }

    /** Public: record an error manually. */
    captureError(errOrMessage) {
        const message = stringify(errOrMessage);
        if (this.shouldCapture(message)) this.recordError(message);
    }

    recordError(message) {
        this.errorBuffer.push({ timestamp: new Date().toISOString(), message });
        if (this.errorBuffer.length > MAX_ERRORS) this.errorBuffer.shift();
        this.alertCount++;
        this.updateTabState();
    }

    /** Public: add a host telemetry event to the rolling activity trail. */
    log(data) {
        this.eventBuffer.push({ timestamp: new Date().toISOString(), ...data });
        if (this.eventBuffer.length > MAX_EVENTS) this.eventBuffer.shift();
    }

    // ---------- Polls ----------

    async loadPolls(url) {
        if (!url) { this.setPolls([]); return; }
        try {
            const response = await fetch(url, { cache: 'no-cache' });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            this.setPolls(await response.json());
        } catch (err) {
            console.warn(`Beta Bug: couldn't load polls from ${url}:`, err);
        }
    }

    setPolls(rules) {
        this.pollRules = (Array.isArray(rules) ? rules : []).filter(
            (r) => r && Array.isArray(r.polls) && (typeof r.url === 'string' || typeof r.event === 'string'),
        );
        this.pendingPolls = this.pendingPolls.filter((entry) => this.pollRules.includes(entry.rule));
        this.checkUrl();
        const early = this.earlyEvents.splice(0);
        early.forEach(([name, data]) => this.trigger(name, data));
    }

    resetPolls() {
        [['local', STORE.answered], ['local', STORE.seen], ['session', STORE.snoozed]].forEach(([kind, key]) => {
            try { storageOf(kind)?.removeItem(key); } catch { /* ignore */ }
        });
        this.pendingPolls = [];
        this.updateTabState();
        this.checkUrl();
    }

    /** Public: fire a named poll event (e.g. 'newRecord'). */
    trigger(name, data) {
        if (!name) return;
        if (!this.pollRules) {
            if (this.earlyEvents.length < 20) this.earlyEvents.push([name, data]);
            return;
        }
        this.enqueue(this.pollRules.filter((r) => r.event === name && (!r.url || urlMatches(r.url))), 'event', data);
    }

    installLocationHooks() {
        window.addEventListener('hashchange', this.onLocationChange);
        window.addEventListener('popstate', this.onLocationChange);
        // pushState/replaceState don't fire events, so wrap them for history-API routers.
        this.historyWrappers = {};
        this.historyOriginals = {};
        for (const method of ['pushState', 'replaceState']) {
            const original = history[method];
            const onChange = this.onLocationChange;
            const wrapper = function (...args) {
                const result = original.apply(this, args);
                queueMicrotask(onChange);
                return result;
            };
            this.historyOriginals[method] = original;
            this.historyWrappers[method] = wrapper;
            history[method] = wrapper;
        }
    }

    uninstallLocationHooks() {
        window.removeEventListener('hashchange', this.onLocationChange);
        window.removeEventListener('popstate', this.onLocationChange);
        for (const method of Object.keys(this.historyWrappers || {})) {
            if (history[method] === this.historyWrappers[method]) history[method] = this.historyOriginals[method];
        }
    }

    /** Re-evaluate URL rules against the current location. */
    checkUrl() {
        if (!this.pollRules || !this.widget) return;
        // Forget page-specific questions once the user has left that page.
        const before = this.pendingPolls.length;
        this.pendingPolls = this.pendingPolls.filter((entry) => entry.source !== 'url' || urlMatches(entry.rule.url));
        if (this.pendingPolls.length !== before) this.onPendingChanged();
        this.enqueue(this.pollRules.filter((r) => r.url && !r.event && urlMatches(r.url)), 'url');
    }

    enqueue(rules, source, data) {
        if (!rules.length) return;
        const answered = readSet('local', STORE.answered);
        const snoozed = readSet('session', STORE.snoozed);
        let autoShow = false;
        let added = false;

        for (const rule of rules) {
            const fresh = rule.polls.filter((poll) => {
                if (!poll || !poll.q) return false;
                const id = pollId(poll);
                return !answered.has(id) && !snoozed.has(id) && !this.pendingPolls.some((e) => pollId(e.poll) === id);
            });
            if (!fresh.length) continue;
            added = true;
            this.pendingPolls.push(...fresh.map((poll) => ({ rule, poll, source, data })));

            const attention = rule.attention || 'wave';
            if (attention === 'show') {
                autoShow = true;
            } else if (attention === 'show_at_first_view') {
                const key = ruleKey(rule);
                if (!readSet('local', STORE.seen).has(key)) {
                    addToSet('local', STORE.seen, key);
                    autoShow = true;
                }
            }
        }

        if (!added) return;
        this.onPendingChanged();
        if (autoShow) {
            // Let the tab finish snapping into place before opening.
            setTimeout(() => {
                if (!this.isOpen && !this.isDragging && this.pendingPolls.length) this.open('question');
            }, 400);
        }
    }

    /** Pending questions changed: refresh the tab and any open question view. */
    onPendingChanged() {
        this.updateTabState();
        if (this.isOpen && this.mode === 'question' && !this.popoverEl.classList.contains('view-success')) {
            if (this.pendingPolls.length) this.renderQuestion();
            else this.close();
        }
    }

    // ---------- Rendering ----------

    render() {
        this.shadowRoot.innerHTML = `
            <style>
                :host {
                    --primary: #4f46e5;
                    --primary-hover: #4338ca;
                    --alert: #ff4757;
                    --alert-hover: #e8414f;
                    --question: #ec4899;
                    --question-hover: #db2777;
                    --question-soft: #fdf2f8;
                    --bg: #ffffff;
                    --text: #1f2937;
                    --text-muted: #6b7280;
                    --border: #e5e7eb;
                    --code-bg: #f1f2f6;
                    font-family: system-ui, -apple-system, sans-serif;
                }

                #widget { position: fixed; z-index: 99999; touch-action: none; top: 50%; right: 0; }
                /* hide-until-needed: still laid out (so it snaps into place) but invisible and inert.
                   The fade lives on #tab because #widget's inline transition is used for snapping. */
                #widget.concealed { pointer-events: none; }
                #widget.concealed #tab { opacity: 0; visibility: hidden; transition: opacity 0.25s, visibility 0s 0.25s; }

                /* ----- Tab ----- */
                #tab {
                    background-color: var(--primary);
                    color: white;
                    font-weight: 600;
                    font-size: 0.875rem;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    gap: 3px;
                    cursor: grab;
                    user-select: none;
                    box-shadow: 0 4px 6px -1px rgba(0,0,0,0.1);
                    transition: background-color 0.2s, opacity 0.25s, visibility 0s;
                    padding: 0.5rem 0.5rem;
                    white-space: nowrap;
                    border: none;
                    font-family: inherit;
                }
                #tab:hover { background-color: var(--primary-hover); }
                #tab:active { cursor: grabbing; }
                #tab:focus-visible { outline: 2px solid var(--text); outline-offset: 2px; }
                #tab svg { width: 16px; height: 16px; fill: currentColor; flex: none; }
                #tab .alert-label, #tab .question-label, #tab .badge { display: none; }

                /* Error alert: red "Beta Bug" with a count */
                #widget.alert #tab { background-color: var(--alert); animation: pulse 1.6s ease-in-out 3; }
                #widget.alert #tab:hover { background-color: var(--alert-hover); }
                #widget.alert #tab .feedback-label { display: none; }
                #widget.alert #tab .alert-label { display: inline; }
                #widget.alert #tab .badge {
                    display: inline-flex; align-items: center; justify-content: center;
                    min-width: 1.25em; height: 1.25em; padding: 0 0.3em; box-sizing: border-box;
                    border-radius: 999px; background: white; color: var(--alert);
                    font-size: 0.75rem; writing-mode: horizontal-tb;
                }
                @keyframes pulse {
                    0%, 100% { box-shadow: 0 0 0 0 rgba(255,71,87,0.6); }
                    50% { box-shadow: 0 0 0 8px rgba(255,71,87,0); }
                }

                /* Pending poll: pink "Question" that flaps while closed */
                #widget.question #tab { background-color: var(--question); }
                #widget.question #tab:hover { background-color: var(--question-hover); }
                #widget.question #tab .feedback-label { display: none; }
                #widget.question #tab .question-label { display: inline; }
                #widget.question:not(.is-open):not(.dragging) { animation: flap 3.2s ease-in-out 0.4s infinite; }
                #widget[data-edge="right"] { transform-origin: right center; }
                #widget[data-edge="left"] { transform-origin: left center; }
                #widget[data-edge="top"] { transform-origin: center top; }
                #widget[data-edge="bottom"] { transform-origin: center bottom; }
                @keyframes flap {
                    0%, 36%, 100% { rotate: 0deg; }
                    6% { rotate: -14deg; }
                    12% { rotate: 11deg; }
                    18% { rotate: -8deg; }
                    24% { rotate: 5deg; }
                    30% { rotate: -2deg; }
                }
                @media (prefers-reduced-motion: reduce) {
                    #widget.question, #widget.alert #tab { animation: none !important; }
                }

                /* Orientation based on snapped edge */
                #widget[data-edge="right"] #tab,
                #widget[data-edge="left"] #tab { writing-mode: vertical-rl; padding: 1rem 0.5rem; border-radius: 8px 0 0 8px; }
                #widget[data-edge="left"] #tab { transform: rotate(180deg); }
                #widget[data-edge="right"] #tab svg,
                #widget[data-edge="left"] #tab svg { transform: rotate(90deg); }
                #widget[data-edge="top"] #tab { border-radius: 0 0 8px 8px; }
                #widget[data-edge="bottom"] #tab { border-radius: 8px 8px 0 0; }

                /* ----- Popover ----- */
                #popover {
                    position: absolute;
                    width: 320px;
                    max-width: calc(100vw - 40px); /* 100vw includes any scrollbar */
                    box-sizing: border-box;
                    background: var(--bg);
                    border-radius: 12px;
                    box-shadow: 0 10px 25px -5px rgba(0,0,0,0.1), 0 8px 10px -6px rgba(0,0,0,0.1);
                    border: 1px solid var(--border);
                    padding: 1.25rem;
                    opacity: 0;
                    visibility: hidden;
                    pointer-events: none;
                    transition: opacity 0.2s, transform 0.2s, visibility 0.2s;
                }
                #popover.open { opacity: 1; visibility: visible; pointer-events: auto; }

                #widget[data-edge="right"] #popover { right: calc(100% + 12px); top: 50%; transform: translateY(-50%) scale(0.95); }
                #widget[data-edge="left"] #popover { left: calc(100% + 12px); top: 50%; transform: translateY(-50%) scale(0.95); }
                #widget[data-edge="right"] #popover.open,
                #widget[data-edge="left"] #popover.open { transform: translateY(-50%) scale(1); }

                #widget[data-edge="top"] #popover { top: calc(100% + 12px); left: 50%; transform: translateX(-50%) scale(0.95); }
                #widget[data-edge="bottom"] #popover { bottom: calc(100% + 12px); left: 50%; transform: translateX(-50%) scale(0.95); }
                #widget[data-edge="top"] #popover.open,
                #widget[data-edge="bottom"] #popover.open { transform: translateX(-50%) scale(1); }

                /* ----- Form ----- */
                .header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.75rem; }
                .header h3 { margin: 0; font-size: 1.125rem; color: var(--text); }
                .close-btn { background: none; border: none; font-size: 1.25rem; line-height: 1; cursor: pointer; color: var(--text-muted); padding: 0.25rem; }
                p.intro { margin: 0 0 0.5rem; color: var(--text-muted); font-size: 0.875rem; line-height: 1.4; }

                .form-group { margin-bottom: 1rem; }
                label { display: block; font-size: 0.875rem; font-weight: 500; margin-bottom: 0.25rem; color: var(--text); }
                select, textarea { width: 100%; box-sizing: border-box; padding: 0.5rem; border: 1px solid var(--border); border-radius: 6px; font-family: inherit; font-size: 0.875rem; outline: none; background: var(--bg); color: var(--text); }
                select:focus, textarea:focus { border-color: var(--primary); }
                textarea { resize: vertical; min-height: 80px; }

                #log-output {
                    background: var(--code-bg);
                    color: var(--alert);
                    padding: 0.75rem;
                    border-radius: 6px;
                    font-family: ui-monospace, monospace;
                    font-size: 0.8125rem;
                    margin: 0 0 1rem;
                    max-height: 110px;
                    overflow-y: auto;
                    white-space: pre-wrap;
                    word-break: break-word;
                }
                #log-more { display: block; margin-top: 0.5rem; color: var(--text-muted); font-family: system-ui, sans-serif; font-size: 0.75rem; }

                .actions { display: flex; gap: 0.75rem; }
                .actions button { flex: 1; border: none; padding: 0.625rem; border-radius: 6px; font-weight: 600; font-family: inherit; cursor: pointer; transition: background-color 0.2s; }
                #submit { background: var(--primary); color: white; }
                #submit:hover { background: var(--primary-hover); }
                #submit:disabled { opacity: 0.7; cursor: not-allowed; }
                #dismiss { display: none; background: #e5e7eb; color: var(--text); }
                #dismiss:hover { background: #d1d5db; }
                .status { display: none; margin: 0.75rem 0 0; font-size: 0.8125rem; color: var(--alert); }
                .status.show { display: block; }

                /* Alert mode: an error was captured */
                .alert-only { display: none; }
                #popover.mode-alert .alert-only { display: block; }
                #popover.mode-alert .feedback-only { display: none; }
                #popover.mode-alert #dismiss { display: block; }

                /* ----- Question view ----- */
                #question-state { display: none; }
                #popover.view-question #form-state { display: none; }
                #popover.view-question #question-state { display: block; }
                #question-state.busy { opacity: 0.6; pointer-events: none; }
                #q-progress { margin: -0.5rem 0 0.5rem; font-size: 0.75rem; color: var(--text-muted); }
                #q-text { margin: 0 0 0.875rem; font-size: 1rem; font-weight: 600; line-height: 1.4; color: var(--text); }
                #q-answers { display: flex; flex-wrap: wrap; gap: 0.5rem; }
                #q-answers:empty { display: none; }
                .answer {
                    flex: 1 1 auto;
                    padding: 0.5rem 0.875rem;
                    border: 1px solid var(--border);
                    border-radius: 999px;
                    background: var(--bg);
                    color: var(--text);
                    font: inherit;
                    font-size: 0.875rem;
                    cursor: pointer;
                    transition: background-color 0.15s, border-color 0.15s, color 0.15s;
                }
                .answer:hover, .answer:focus-visible { border-color: var(--question); background: var(--question-soft); color: var(--question-hover); outline: none; }
                #q-free { margin-top: 0.75rem; }
                #q-free[hidden] { display: none; }
                #q-free textarea { min-height: 60px; }
                #q-free textarea:focus { border-color: var(--question); }
                #q-free-send { margin-top: 0.5rem; width: 100%; border: none; padding: 0.55rem; border-radius: 6px; background: var(--question); color: white; font: inherit; font-weight: 600; cursor: pointer; }
                #q-free-send:hover { background: var(--question-hover); }
                #q-free-send:disabled { opacity: 0.5; cursor: not-allowed; }
                .link-btn { display: block; margin: 0.875rem auto 0; background: none; border: none; padding: 0.25rem; color: var(--text-muted); font: inherit; font-size: 0.8125rem; text-decoration: underline; cursor: pointer; }
                .link-btn:hover { color: var(--text); }

                /* Success state */
                #success-state { display: none; text-align: center; padding: 1.5rem 0; }
                #success-state svg { width: 48px; height: 48px; fill: #10b981; margin-bottom: 0.5rem; }
                #success-state h3 { margin: 0 0 0.25rem; color: var(--text); }
                #success-state p { margin: 0; font-size: 0.875rem; color: var(--text-muted); }
                #popover.view-success #form-state,
                #popover.view-success #question-state { display: none; }
                #popover.view-success #success-state { display: block; }
            </style>

            <div id="widget" data-edge="right">
                <button id="tab" type="button" aria-haspopup="dialog" aria-expanded="false" aria-controls="popover">
                    ${BUG_ICON}
                    <span class="feedback-label">Feedback</span>
                    <span class="question-label">Question</span>
                    <span class="alert-label">Beta Bug</span>
                    <span class="badge" id="badge"></span>
                </button>
                <div id="popover" role="dialog" aria-labelledby="title">
                    <div id="form-state">
                        <div class="header">
                            <h3 id="title">Send Feedback</h3>
                            <button class="close-btn" type="button" aria-label="Close">&times;</button>
                        </div>
                        <div class="alert-only">
                            <p class="intro">We're in Beta-Mode and an unexpected event was logged on your machine:</p>
                            <div id="log-output"></div>
                        </div>
                        <div class="form-group feedback-only">
                            <label for="category">Category</label>
                            <select id="category">
                                <option value="bug">Report an Issue</option>
                                <option value="feature">Request a Feature</option>
                                <option value="general">General Feedback</option>
                            </select>
                        </div>
                        <div class="form-group">
                            <label for="description" id="description-label">Description</label>
                            <textarea id="description" placeholder="What's going wrong?"></textarea>
                        </div>
                        <div class="actions">
                            <button id="dismiss" type="button">Don't Report</button>
                            <button id="submit" type="button">Send Report</button>
                        </div>
                        <p id="status" class="status" role="alert"></p>
                    </div>
                    <div id="question-state">
                        <div class="header">
                            <h3>Quick Question</h3>
                            <button class="close-btn" type="button" aria-label="Close">&times;</button>
                        </div>
                        <p id="q-progress"></p>
                        <p id="q-text"></p>
                        <div id="q-answers" role="group" aria-labelledby="q-text"></div>
                        <div id="q-free" hidden>
                            <textarea id="q-free-input" aria-labelledby="q-text"></textarea>
                            <button id="q-free-send" type="button" disabled>Send</button>
                        </div>
                        <p id="q-status" class="status" role="alert"></p>
                        <button id="q-later" class="link-btn" type="button">Not now</button>
                    </div>
                    <div id="success-state" role="status">
                        ${CHECK_ICON}
                        <h3 id="success-title">Thank you!</h3>
                        <p id="success-text">Your feedback has been submitted successfully.</p>
                    </div>
                </div>
            </div>
        `;
    }

    setupElements() {
        const $ = (sel) => this.shadowRoot.querySelector(sel);
        this.widget = $('#widget');
        this.tab = $('#tab');
        this.popoverEl = $('#popover');
        this.badge = $('#badge');
        this.titleEl = $('#title');
        this.logOutput = $('#log-output');
        this.category = $('#category');
        this.description = $('#description');
        this.descriptionLabel = $('#description-label');
        this.submitBtn = $('#submit');
        this.dismissBtn = $('#dismiss');
        this.status = $('#status');
        this.questionState = $('#question-state');
        this.qProgress = $('#q-progress');
        this.qText = $('#q-text');
        this.qAnswers = $('#q-answers');
        this.qFree = $('#q-free');
        this.qFreeInput = $('#q-free-input');
        this.qFreeSend = $('#q-free-send');
        this.qStatus = $('#q-status');
        this.qLater = $('#q-later');
        this.successTitle = $('#success-title');
        this.successText = $('#success-text');

        this.shadowRoot.querySelectorAll('.close-btn').forEach((btn) => btn.addEventListener('click', () => this.close()));
        // Keyboard activation (pointer clicks are handled by the drag logic).
        this.tab.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.toggle(); }
        });
        this.updateTabState();
    }

    updateTabState() {
        if (!this.widget) return; // not rendered yet; state is applied on connect
        const alerting = this.alertCount > 0;
        const asking = !alerting && this.pendingPolls.length > 0;
        this.widget.classList.toggle('alert', alerting);
        this.widget.classList.toggle('question', asking);
        // hide-until-needed: only show the tab when there is an error, a question, or it's open.
        const needed = alerting || this.pendingPolls.length > 0 || this.isOpen;
        this.widget.classList.toggle('concealed', this.hasAttribute('hide-until-needed') && !needed);
        this.badge.textContent = this.alertCount > 99 ? '99+' : String(this.alertCount);
        let label = 'Send feedback';
        if (alerting) label = `Beta Bug: ${this.alertCount} unexpected error${this.alertCount === 1 ? '' : 's'} captured. Open to report.`;
        else if (asking) label = `Question for you: ${this.pendingPolls[0].poll.q}`;
        this.tab.setAttribute('aria-label', label);
        // A new error while the feedback form is open switches it to the alert view.
        if (this.isOpen && alerting && this.mode === 'feedback') {
            this.mode = 'alert';
            this.applyMode();
        }
    }

    /** Switch the report form's copy between general feedback and error-alert mode. */
    applyMode() {
        const alerting = this.mode === 'alert';
        this.popoverEl.classList.toggle('mode-alert', alerting);
        if (alerting) {
            const latest = this.errorBuffer[this.errorBuffer.length - 1];
            const more = Math.min(this.alertCount, this.errorBuffer.length) - 1;
            this.logOutput.textContent = latest ? latest.message : '';
            if (more > 0) {
                const note = document.createElement('span');
                note.id = 'log-more';
                note.textContent = `+ ${more} more error${more === 1 ? '' : 's'} will be included`;
                this.logOutput.append(note);
            }
            this.titleEl.textContent = 'Beta-Mode Alert';
            this.descriptionLabel.textContent = 'What were you doing? (optional)';
            this.description.placeholder = 'What were you doing when this happened?';
            this.submitBtn.textContent = 'Report It';
        } else {
            this.titleEl.textContent = 'Send Feedback';
            this.descriptionLabel.textContent = 'Description';
            this.description.placeholder = "What's going wrong?";
            this.submitBtn.textContent = 'Send Report';
        }
    }

    renderQuestion() {
        const entry = this.pendingPolls[0];
        if (!entry) return;
        const { poll } = entry;
        const options = Array.isArray(poll.a) ? poll.a.map(String) : [];
        const fixed = options.filter((a) => a !== FREE_TEXT);
        const allowFree = options.includes(FREE_TEXT) || !options.length;

        const total = this.questionsAnswered + this.pendingPolls.length;
        this.qProgress.textContent = total > 1 ? `Question ${this.questionsAnswered + 1} of ${total}` : '';
        this.qText.textContent = poll.q;

        this.qAnswers.replaceChildren(...fixed.map((text) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'answer';
            btn.textContent = text;
            btn.addEventListener('click', () => this.answerPoll(text, false));
            return btn;
        }));

        this.qFree.hidden = !allowFree;
        this.qFreeInput.value = '';
        this.qFreeInput.placeholder = fixed.length ? 'Something else? Tell us…' : 'Type your answer…';
        this.qFreeSend.disabled = true;
        this.qStatus.classList.remove('show');
    }

    // ---------- Drag & snap ----------

    setupDragLogic() {
        let startX, startY, initialLeft, initialTop;
        let hasMoved = false;

        this.tab.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            this.isDragging = true;
            hasMoved = false;
            startX = e.clientX;
            startY = e.clientY;
            this.widget.classList.add('dragging'); // stop the flap so we measure the resting box
            const rect = this.widget.getBoundingClientRect();
            initialLeft = rect.left;
            initialTop = rect.top;
            this.tab.setPointerCapture(e.pointerId);
        });

        this.tab.addEventListener('pointermove', (e) => {
            if (!this.isDragging) return;
            const dx = e.clientX - startX;
            const dy = e.clientY - startY;
            if (!hasMoved && (Math.abs(dx) > 3 || Math.abs(dy) > 3)) {
                hasMoved = true;
                if (this.isOpen) this.close();
                this.widget.style.transition = 'none';
            }
            if (hasMoved) {
                this.widget.style.left = `${initialLeft + dx}px`;
                this.widget.style.top = `${initialTop + dy}px`;
            }
        });

        const end = (e) => {
            if (!this.isDragging) return;
            this.isDragging = false;
            if (this.tab.hasPointerCapture(e.pointerId)) this.tab.releasePointerCapture(e.pointerId);
            if (hasMoved) this.calculateSnap();
            else if (e.type === 'pointerup') this.toggle();
            this.widget.classList.remove('dragging');
        };
        this.tab.addEventListener('pointerup', end);
        this.tab.addEventListener('pointercancel', end);
    }

    static edgeLength(edge) {
        const { width, height } = viewportSize();
        return edge === 'top' || edge === 'bottom' ? width : height;
    }

    calculateSnap() {
        const rect = this.widget.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const { width: w, height: h } = viewportSize();
        const distances = { top: cy, bottom: h - cy, left: cx, right: w - cx };
        const edge = Object.keys(distances).reduce((a, b) => (distances[a] < distances[b] ? a : b));
        this.snapToEdge(edge, edge === 'left' || edge === 'right' ? cy : cx);
    }

    snapToEdge(edge, pos) {
        if (!this.widget) return;
        this.edge = edge;
        const length = BetaBug.edgeLength(edge);
        this.edgeRatio = length > 0 ? Math.max(0, Math.min(1, pos / length)) : 0.5;
        this.widget.style.transition = 'left 0.3s cubic-bezier(0.25, 1, 0.5, 1), top 0.3s cubic-bezier(0.25, 1, 0.5, 1)';
        this.widget.style.right = 'auto';
        this.widget.setAttribute('data-edge', edge);

        requestAnimationFrame(() => {
            // offsetWidth/Height are unaffected by the flap rotation.
            const width = this.widget.offsetWidth;
            const height = this.widget.offsetHeight;
            const { width: w, height: h } = viewportSize();
            this.lastViewport = { width: w, height: h };
            const clampX = Math.max(0, Math.min(pos - width / 2, w - width));
            const clampY = Math.max(0, Math.min(pos - height / 2, h - height));
            const [left, top] = {
                top: [clampX, 0],
                bottom: [clampX, h - height],
                left: [0, clampY],
                right: [w - width, clampY],
            }[edge];
            this.widget.style.left = `${left}px`;
            this.widget.style.top = `${top}px`;
        });
    }

    // ---------- Popover ----------

    toggle() { this.isOpen ? this.close() : this.open(); }

    /** Open the popover. Without a mode: error alert first, then a pending question, then feedback. */
    open(mode) {
        clearTimeout(this.resetTimer);
        clearTimeout(this.autoCloseTimer);
        let next = mode || (this.alertCount > 0 ? 'alert' : this.pendingPolls.length ? 'question' : 'feedback');
        if (next === 'question' && !this.pendingPolls.length) next = 'feedback';
        this.mode = next;

        this.popoverEl.classList.remove('view-success');
        this.popoverEl.classList.toggle('view-question', next === 'question');
        this.status.classList.remove('show');
        if (next === 'question') {
            this.questionsAnswered = 0;
            this.renderQuestion();
        } else {
            this.applyMode();
            if (next === 'alert') this.category.value = 'bug';
        }

        this.isOpen = true;
        this.widget.classList.add('is-open');
        this.updateTabState();
        this.tab.setAttribute('aria-expanded', 'true');
        this.popoverEl.style.margin = '0';
        this.popoverEl.classList.add('open');
        this.keepPopoverOnScreen();
        const focusTarget = next === 'question'
            ? this.qAnswers.querySelector('button') || this.qFreeInput
            : this.description;
        focusTarget.focus({ preventScroll: true });
    }

    close() {
        if (!this.isOpen) return;
        this.isOpen = false;
        this.widget.classList.remove('is-open');
        this.updateTabState();
        this.tab.setAttribute('aria-expanded', 'false');
        this.popoverEl.classList.remove('open');
        clearTimeout(this.autoCloseTimer);
        this.resetTimer = setTimeout(() => {
            this.popoverEl.classList.remove('view-success', 'view-question');
            this.status.classList.remove('show');
            this.description.value = '';
        }, 250);
    }

    /** Nudge the popover back inside the viewport when the tab sits near a corner. */
    keepPopoverOnScreen() {
        const pad = 8;
        const rect = this.popoverEl.getBoundingClientRect();
        const { width: w, height: h } = viewportSize();
        let dx = 0;
        let dy = 0;
        if (rect.left < pad) dx = pad - rect.left;
        else if (rect.right > w - pad) dx = w - pad - rect.right;
        if (rect.top < pad) dy = pad - rect.top;
        else if (rect.bottom > h - pad) dy = h - pad - rect.bottom;
        this.popoverEl.style.margin = `${dy}px 0 0 ${dx}px`;
    }

    showSuccess(title, text, closeAfter) {
        this.successTitle.textContent = title;
        this.successText.textContent = text;
        this.popoverEl.classList.add('view-success');
        this.autoCloseTimer = setTimeout(() => this.close(), closeAfter);
    }

    // ---------- Sending ----------

    context() {
        return {
            url: window.location.href,
            userAgent: navigator.userAgent,
            viewport: { width: window.innerWidth, height: window.innerHeight },
            timestamp: new Date().toISOString(),
        };
    }

    /** Deliver a payload to the endpoint (or the console in mock mode). Throws on failure. */
    async send(payload) {
        try {
            if (this.mock) {
                console.log(`🚀 Beta Bug ${payload.kind} (mock):`, JSON.stringify(payload, null, 2));
                await new Promise((r) => setTimeout(r, 400));
            } else {
                const response = await fetch(this.endpoint, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload),
                });
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
            }
            this.dispatchEvent(new CustomEvent('beta-bug-sent', { detail: payload, bubbles: true, composed: true }));
        } catch (error) {
            // Use the original console.error so our own failure doesn't re-trigger the alert.
            this.originalConsoleError.call(console, `Beta Bug: failed to send ${payload.kind}:`, error);
            this.dispatchEvent(new CustomEvent('beta-bug-failed', { detail: { payload, error }, bubbles: true, composed: true }));
            throw error;
        }
    }

    setupFormLogic() {
        this.submitBtn.addEventListener('click', () => this.submit());
        this.dismissBtn.addEventListener('click', () => {
            // Acknowledge the alert; errors stay in the buffer as context for any later report.
            this.alertCount = 0;
            this.updateTabState();
            this.close();
        });
    }

    buildPayload() {
        const alerting = this.mode === 'alert';
        return {
            kind: 'report',
            sessionId: this.sessionId,
            category: alerting ? 'bug' : this.category.value,
            trigger: alerting ? 'error-alert' : 'user',
            description: this.description.value,
            context: this.context(),
            logs: {
                errors: [...this.errorBuffer],
                activity: [...this.eventBuffer],
            },
        };
    }

    async submit() {
        const payload = this.buildPayload();
        const label = this.submitBtn.textContent;
        this.submitBtn.disabled = true;
        this.submitBtn.textContent = 'Sending...';
        this.status.classList.remove('show');

        try {
            await this.send(payload);
            // Delivered: these errors are reported, so don't resend them.
            this.errorBuffer = [];
            this.alertCount = 0;
            this.updateTabState();
            this.showSuccess('Thank you!', 'Your feedback has been submitted successfully.', 2500);
        } catch {
            this.status.textContent = "Couldn't send the report. Please try again.";
            this.status.classList.add('show');
        } finally {
            this.submitBtn.disabled = false;
            this.submitBtn.textContent = label;
        }
    }

    setupQuestionLogic() {
        this.qFreeInput.addEventListener('input', () => {
            this.qFreeSend.disabled = !this.qFreeInput.value.trim();
        });
        this.qFreeInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && !e.shiftKey && this.qFreeInput.value.trim()) {
                e.preventDefault();
                this.answerPoll(this.qFreeInput.value.trim(), true);
            }
        });
        this.qFreeSend.addEventListener('click', () => {
            const text = this.qFreeInput.value.trim();
            if (text) this.answerPoll(text, true);
        });
        this.qLater.addEventListener('click', () => {
            // Snooze everything pending for the rest of this browser session.
            addToSet('session', STORE.snoozed, this.pendingPolls.map((e) => pollId(e.poll)));
            this.pendingPolls = [];
            this.updateTabState();
            this.close();
        });
    }

    async answerPoll(answer, freeText) {
        const entry = this.pendingPolls[0];
        if (!entry || this.questionState.classList.contains('busy')) return;
        const payload = {
            kind: 'poll',
            sessionId: this.sessionId,
            poll: { id: pollId(entry.poll), question: entry.poll.q, options: entry.poll.a || [] },
            answer,
            freeText,
            trigger: entry.source === 'url'
                ? { type: 'url', url: entry.rule.url }
                : { type: 'event', event: entry.rule.event, ...(entry.data !== undefined && { data: entry.data }) },
            context: this.context(),
        };

        this.questionState.classList.add('busy');
        this.qStatus.classList.remove('show');
        try {
            await this.send(payload);
            addToSet('local', STORE.answered, pollId(entry.poll));
            this.pendingPolls = this.pendingPolls.filter((e) => e !== entry);
            this.questionsAnswered++;
            this.updateTabState();
            if (this.pendingPolls.length) this.renderQuestion();
            else this.showSuccess('Thanks!', 'Your answer has been recorded.', 1500);
        } catch {
            this.qStatus.textContent = "Couldn't send your answer. Please try again.";
            this.qStatus.classList.add('show');
        } finally {
            this.questionState.classList.remove('busy');
        }
    }
}

if (!customElements.get('beta-bug')) customElements.define('beta-bug', BetaBug);
