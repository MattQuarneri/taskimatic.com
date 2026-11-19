/**
 * <beta-bug> — beta feedback, error capture, in-context polls and status notices.
 *
 * - A draggable "Feedback" tab that snaps to the nearest screen edge and opens a feedback popover.
 * - Automatically captures console.error, uncaught errors and unhandled promise rejections.
 *   When one is captured, the tab switches to a red "Beta Bug" alert with a count, and the popover
 *   shows the captured error with "Don't Report" / "Report It" actions.
 * - Hosts can push an activity trail with `element.log({...})`; it is sent along with every report.
 * - A config file (see `config`) can define:
 *     polls  — questions asked when a matching URL is viewed or a named event is triggered.
 *              The tab turns pink and reads "Question".
 *     status — notices such as "We know this feature is buggy right now". The tab shows the
 *              status label and a speech bubble with the message.
 *   Both can draw attention with a "flap", "wave" or "heartbeat" animation.
 *
 * Tab priority: error alert > poll question > status > plain "Feedback".
 *
 * Attributes:
 *   api       Base URL of the Betabug API (see betabug.openAPI.json / betabug.sql), e.g.
 *             "https://api.example.com/betabug". When set, the control file comes from
 *             GET {api}/rpc/config and data is POSTed to {api}/rpc/report and
 *             {api}/rpc/poll_response.
 *   app       App id sent to the API and in every payload (default "default").
 *   api-key   Optional public/anon key, sent as `apikey` and `Authorization: Bearer` headers
 *             (Supabase-style gateways). Never put a secret here.
 *   api-schema
 *             Schema name sent as Accept-Profile/Content-Profile (default "betabug").
 *   api-timeout
 *             Milliseconds to wait for the API's control file before falling back (default 3000).
 *   config    URL of the static control file, e.g. "./betabug.json". Used when there is no
 *             `api`, or the API doesn't answer in time.
 *   config-refresh
 *             Seconds between control-file refreshes (min 15). Overrides the server's
 *             `refresh` hint; 0 or unset with no hint = load once.
 *   endpoint  URL to POST reports and poll answers to when there is no `api`
 *             (default "/bugreport"). Payloads carry `kind: "report"` or `kind: "poll"`.
 *   mock      If present, payloads are logged to the console instead of POSTed.
 *   edge      Initial edge: right (default) | left | top | bottom.
 *   starting-position
 *             left-lower-third | left-lower-corner | bottom-right | bottom-mid |
 *             bottom-left | right-lower-third | right-bottom-corner. Overrides `edge`.
 *             The spelling left-lower-thrird is also accepted.
 *   alert-style
 *             Set to "pow" for a jagged comic-book error alert tab.
 *   hide-until-needed
 *             If present, the tab stays hidden until it has something to say: a captured error,
 *             a pending poll question, an active status, or the popover being opened
 *             (automatically or via open()). It hides again once all of those are handled.
 *
 * Control file (from the API or the static file):
 *   {
 *     "refresh": 300,                                       // optional: re-fetch every N seconds
 *     "polls": [
 *       { "url": "monytyme.html#/app/cards/details",        // page to ask on, and/or…
 *         "event": "newRecord",                             // …event to ask on (see trigger())
 *         "polls": [{ "p": "T1", "q": "Do you track transactions?",
 *                     "a": ["Yes", "Maybe", "{free_text}"] }],
 *         "attention": "flap" }
 *     ],
 *     "status": [
 *       { "id": "cards-buggy",
 *         "url": "monytyme.html#/app/cards/*",              // and/or "event": "syncTrouble"
 *         "message": "We know this feature is buggy right now",
 *         "label": "Heads up",                              // tab text (default "Heads up")
 *         "attention": "heartbeat",                         // flap | wave | heartbeat | none
 *         "color": "#d97706" }                              // optional tab color
 *     ]
 *   }
 *   (A bare array is treated as the "polls" list.)
 *
 *   url        Matched against the current page. The part before "#" must match the end of the
 *              path ("monytyme.html" matches "/app/monytyme.html"; omit it to match any page).
 *              The part after "#" must match the hash route exactly (query and trailing slash
 *              ignored). "*" is a wildcard in either part: "#/app/cards/*".
 *   event      Name passed to trigger(). With `url` as well, the event only counts on that page.
 *
 *   Poll rules:
 *     polls      p = stable poll id (answers are remembered per id), q = question,
 *                a = answer choices; "{free_text}" adds a free-text answer box.
 *     attention  "flap" (default) | "wave" | "heartbeat" | "none": animate the pink tab until opened.
 *                "show": open the question immediately, every time it's triggered (then flap).
 *                "show_at_first_view": open immediately the first time on this browser, then flap.
 *     An answered poll is never asked again on this browser. "Not now" snoozes the pending
 *     questions for the rest of the browser session.
 *
 *   Status records:
 *     A URL status shows while that page is open; an event status shows from trigger() until
 *     dismissed (or until the page changes, if it also has a url). "Got it" hides a status for
 *     the rest of the browser session. Active status ids are included in reports.
 *
 * Public API:
 *   log(data)              Add an activity event (rolling buffer of 50).
 *   captureError(errOrMsg) Manually record an error (rolling buffer of 20).
 *   trigger(name, data)    Fire an event for polls/statuses, e.g. trigger('newRecord'). Code without
 *                          a reference to the element can instead dispatch on document:
 *                          new CustomEvent('beta-bug-trigger', { detail: 'newRecord' })
 *                          (or detail: { event: 'newRecord', data }).
 *   showStatus(record)     Show a status from code, e.g. { message, label, attention, color, id }.
 *   clearStatus(id)        Remove a status (all statuses if no id).
 *   setConfig(config)      Provide a control file directly instead of loading one.
 *   reloadConfig()         Fetch the control file now (API first, then the static file).
 *   resetMemory()          Forget answered/seen/snoozed polls and dismissed statuses on this
 *                          browser (handy for testing).
 *   open(mode) / close()   Show or hide the popover; mode = 'feedback' | 'alert' | 'question' | 'status'.
 *   shouldCapture(message) Override to filter which console errors are captured.
 *
 * Events (bubbling, composed):
 *   beta-bug-config  detail: { source: 'api'|'file', config } — a control file was applied.
 *   beta-bug-sent    detail: payload — report or poll answer delivered.
 *   beta-bug-failed  detail: { payload, error } — delivery failed.
 */

const MAX_ERRORS = 20;
const MAX_EVENTS = 50;
const EDGES = ['right', 'left', 'top', 'bottom'];
const STARTING_POSITIONS = {
    'left-lower-third': ['left', 2 / 3],
    'left-lower-thrird': ['left', 2 / 3],
    'left-lower-corner': ['left', 1],
    'bottom-right': ['bottom', 1],
    'bottom-mid': ['bottom', 0.5],
    'bottom-left': ['bottom', 0],
    'right-lower-third': ['right', 2 / 3],
    'right-bottom-corner': ['right', 1],
};
const FREE_TEXT = '{free_text}';
const ANIMATIONS = ['flap', 'wave', 'heartbeat', 'none'];
const BUBBLE_MS = 8000;
const STORE = {
    answered: 'beta_polls_answered',
    seen: 'beta_polls_seen',
    snoozed: 'beta_polls_snoozed',
    statusDismissed: 'beta_status_dismissed',
};

const BUG_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20,8h-2.81c-0.45-1.73-1.48-3.22-2.9-4.22L15.71,2.4l-1.42-1.42L12.59,2.7C12.01,2.58,11.41,2.5,10.8,2.5 c-0.61,0-1.21,0.08-1.79,0.2L7.3,1l-1.42,1.42l1.42,1.38C5.87,4.78,4.85,6.27,4.4,8H1.6v2h2.2c-0.07,0.49-0.12,0.99-0.12,1.5 c0,0.51,0.05,1.01,0.12,1.5H1.6v2h2.81c0.45,1.73,1.48,3.22,2.9,4.22L5.89,20.6l1.42,1.42l1.7-1.7c0.58,0.12,1.18,0.2,1.79,0.2 c0.61,0,1.21-0.08,1.79-0.2l1.7,1.7l1.42-1.42l-1.42-1.38c1.41-0.99,2.44-2.48,2.9-4.22h2.81v-2h-2.2c0.07-0.49,0.12-0.99,0.12-1.5 c0-0.51-0.05-1.01-0.12-1.5h2.2V8z M10.8,16.5c-2.76,0-5-2.24-5-5s2.24-5,5-5s5,2.24,5,5S13.56,16.5,10.8,16.5z"/></svg>';
const INFO_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z"/></svg>';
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
const statusId = (record) => String(record.id ?? record.message);
/** A valid animation name, or the fallback (covers "show", "show_at_first_view" and unset). */
const animationFor = (attention, fallback) => (ANIMATIONS.includes(attention) ? attention : fallback);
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
    static get observedAttributes() { return ['api', 'app', 'config', 'config-refresh', 'hide-until-needed']; }

    constructor() {
        super();
        this.attachShadow({ mode: 'open' });
        this.errorBuffer = [];   // captured errors (sent with reports)
        this.eventBuffer = [];   // host-supplied activity trail (sent with reports)
        this.alertCount = 0;     // errors captured since the last report/dismiss
        this.pollRules = null;   // null until config is loaded
        this.statusRules = [];
        this.pendingPolls = [];  // [{ rule, poll, source: 'url'|'event', data }]
        this.activeStatuses = []; // [{ record, source: 'url'|'event'|'api' }]
        this.earlyEvents = [];   // trigger() calls made before config was loaded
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
    get app() { return this.getAttribute('app') || 'default'; }
    get api() { return (this.getAttribute('api') || '').replace(/\/+$/, ''); }

    apiUrl(path, params) {
        const query = params ? `?${new URLSearchParams(params)}` : '';
        return `${this.api}/${path}${query}`;
    }

    /** Headers for API calls: optional anon key, and the schema profile PostgREST expects. */
    apiHeaders(write) {
        const headers = {};
        const key = this.getAttribute('api-key');
        if (key) { headers.apikey = key; headers.Authorization = `Bearer ${key}`; }
        const schema = this.getAttribute('api-schema') || 'betabug';
        headers[write ? 'Content-Profile' : 'Accept-Profile'] = schema;
        if (write) headers['Content-Type'] = 'application/json';
        return headers;
    }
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

        const fallbackEdge = EDGES.includes(this.getAttribute('edge')) ? this.getAttribute('edge') : 'right';
        const position = this.getAttribute('starting-position');
        const [edge, ratio] = Object.prototype.hasOwnProperty.call(STARTING_POSITIONS, position)
            ? STARTING_POSITIONS[position] : [fallbackEdge, 0.5];
        setTimeout(() => this.snapToEdge(edge, BetaBug.edgeLength(edge) * ratio), 0);

        if (this.hasAttribute('api') || this.hasAttribute('config')) this.reloadConfig();
        else if (this.pollRules) this.checkUrl();
    }

    disconnectedCallback() {
        clearTimeout(this.refreshTimer);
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
        if (['api', 'app', 'config'].includes(name) && this.widget && oldValue !== value) {
            if (name !== 'config') this.configSource = null; // a different API: allow static fallback again
            this.reloadConfig();
        }
        if (name === 'config-refresh' && this.widget) this.scheduleRefresh();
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

    // ---------- Config: polls & statuses ----------

    /** GET a JSON document, giving up after timeoutMs. */
    async fetchJson(url, { timeoutMs = 0, headers } = {}) {
        const controller = new AbortController();
        const timer = timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : 0;
        try {
            const response = await fetch(url, { cache: 'no-cache', headers, signal: controller.signal });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const json = await response.json();
            if (!json || typeof json !== 'object') throw new Error('Control file is not a JSON object');
            return json;
        } catch (err) {
            throw err.name === 'AbortError' ? new Error(`timed out after ${timeoutMs}ms`) : err;
        } finally {
            clearTimeout(timer);
        }
    }

    /**
     * Load the control file: the API first; if it doesn't answer (error, non-2xx or timeout),
     * the static `config` file. Once an API config is in use, a failed refresh keeps it.
     */
    async reloadConfig() {
        clearTimeout(this.refreshTimer);
        const file = this.getAttribute('config');
        let config = null;
        let source = null;

        if (this.api) {
            try {
                const page = location.pathname + location.hash.split('?')[0];
                config = await this.fetchJson(
                    this.apiUrl('rpc/config', { app: this.app, page, session_id: this.sessionId }),
                    { timeoutMs: Number(this.getAttribute('api-timeout')) || 3000, headers: this.apiHeaders(false) },
                );
                source = 'api';
            } catch (err) {
                console.warn(`Beta Bug: API control file unavailable (${err.message}).`,
                    this.configSource === 'api' ? 'Keeping the current one.' : file ? `Falling back to ${file}.` : '');
                if (this.configSource === 'api') { this.scheduleRefresh(); return; }
            }
        }
        if (!config && file) {
            try {
                config = await this.fetchJson(file);
                source = 'file';
            } catch (err) {
                console.warn(`Beta Bug: couldn't load ${file}:`, err);
            }
        }

        if (config) {
            this.configSource = source;
            this.refreshHint = Number(config.refresh) || 0;
            this.setConfig(config);
            this.dispatchEvent(new CustomEvent('beta-bug-config', { detail: { source, config }, bubbles: true, composed: true }));
        } else if (!this.pollRules) {
            this.setConfig({}); // nothing available: stop queueing early trigger() calls
        }
        this.scheduleRefresh();
    }

    scheduleRefresh() {
        clearTimeout(this.refreshTimer);
        const seconds = Number(this.getAttribute('config-refresh')) || this.refreshHint || 0;
        if (seconds > 0 && this.isConnected && (this.api || this.getAttribute('config'))) {
            this.refreshTimer = setTimeout(() => this.reloadConfig(), Math.max(15, seconds) * 1000);
        }
    }

    setConfig(config) {
        const cfg = Array.isArray(config) ? { polls: config } : config || {};
        const hasTarget = (r) => typeof r.url === 'string' || typeof r.event === 'string';
        this.pollRules = (Array.isArray(cfg.polls) ? cfg.polls : []).filter(
            (r) => r && Array.isArray(r.polls) && hasTarget(r),
        );
        this.statusRules = (Array.isArray(cfg.status) ? cfg.status : []).filter(
            (r) => r && typeof r.message === 'string' && hasTarget(r),
        );
        // Carry pending questions and active statuses over to the new rules (matched by id), so a
        // refresh doesn't re-open "show" questions or re-pop status bubbles; drop what was removed.
        const rulesByKey = new Map(this.pollRules.map((r) => [ruleKey(r), r]));
        this.pendingPolls = this.pendingPolls.flatMap((entry) => {
            const rule = rulesByKey.get(ruleKey(entry.rule));
            const poll = rule?.polls.find((q) => q && pollId(q) === pollId(entry.poll));
            return rule && poll ? [{ ...entry, rule, poll }] : [];
        });
        const statusesById = new Map(this.statusRules.map((r) => [statusId(r), r]));
        this.activeStatuses = this.activeStatuses.flatMap((e) => {
            if (e.source === 'api') return [e];
            const record = statusesById.get(statusId(e.record));
            return record ? [{ ...e, record }] : [];
        });
        this.checkUrl();
        this.updateTabState();
        const early = this.earlyEvents.splice(0);
        early.forEach(([name, data]) => this.trigger(name, data));
    }

    resetMemory() {
        [
            ['local', STORE.answered], ['local', STORE.seen],
            ['session', STORE.snoozed], ['session', STORE.statusDismissed],
        ].forEach(([kind, key]) => {
            try { storageOf(kind)?.removeItem(key); } catch { /* ignore */ }
        });
        this.pendingPolls = [];
        this.activeStatuses = this.activeStatuses.filter((e) => e.source === 'api');
        this.updateTabState();
        this.checkUrl();
    }

    /** Public: fire a named event for polls and statuses (e.g. 'newRecord'). */
    trigger(name, data) {
        if (!name) return;
        if (!this.pollRules) {
            if (this.earlyEvents.length < 20) this.earlyEvents.push([name, data]);
            return;
        }
        const matches = (r) => r.event === name && (!r.url || urlMatches(r.url));
        this.enqueue(this.pollRules.filter(matches), 'event', data);
        this.statusRules.filter(matches).forEach((r) => this.activateStatus(r, 'event'));
    }

    /** Public: show a status from code. */
    showStatus(record) {
        if (!record || typeof record.message !== 'string') return;
        this.activateStatus(record, 'api');
    }

    /** Public: remove one status by id, or all of them. */
    clearStatus(id) {
        this.activeStatuses = id === undefined ? [] : this.activeStatuses.filter((e) => statusId(e.record) !== String(id));
        this.onStatusChanged();
    }

    activateStatus(record, source) {
        const id = statusId(record);
        if (readSet('session', STORE.statusDismissed).has(id)) return;
        if (this.activeStatuses.some((e) => statusId(e.record) === id)) return;
        this.activeStatuses.push({ record, source });
        this.onStatusChanged();
    }

    dismissStatus(record) {
        const id = statusId(record);
        addToSet('session', STORE.statusDismissed, id);
        this.activeStatuses = this.activeStatuses.filter((e) => statusId(e.record) !== id);
        this.onStatusChanged();
    }

    onStatusChanged() {
        this.updateTabState();
        if (this.isOpen && this.mode === 'status') {
            if (this.activeStatuses.length) this.renderStatus();
            else this.close();
        }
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
        // Forget page-specific questions and statuses once the user has left that page.
        const before = this.pendingPolls.length;
        this.pendingPolls = this.pendingPolls.filter((entry) => entry.source !== 'url' || urlMatches(entry.rule.url));
        if (this.pendingPolls.length !== before) this.onPendingChanged();
        const statusCount = this.activeStatuses.length;
        this.activeStatuses = this.activeStatuses.filter((e) => !e.record.url || urlMatches(e.record.url));
        if (this.activeStatuses.length !== statusCount) this.onStatusChanged();

        const onThisPage = (r) => r.url && !r.event && urlMatches(r.url);
        this.enqueue(this.pollRules.filter(onThisPage), 'url');
        this.statusRules.filter(onThisPage).forEach((r) => this.activateStatus(r, 'url'));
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

            const attention = rule.attention || 'flap';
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
                    --status: #d97706;
                    --bubble-bg: #111827;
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
                #tab svg { width: 16px; height: 16px; fill: currentColor; flex: none; display: block; }
                #tab .icon-bug, #tab .icon-info { display: block; flex: none; line-height: 0; }
                #tab .alert-label, #tab .question-label, #tab .status-label, #tab .badge, #tab span.icon-info { display: none; }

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

                /* Pending poll: pink "Question" */
                #widget.question #tab { background-color: var(--question); }
                #widget.question #tab:hover { background-color: var(--question-hover); }
                #widget.question #tab .feedback-label { display: none; }
                #widget.question #tab .question-label { display: inline; }

                /* Active status: colored label + info icon */
                #widget.has-status #tab { background-color: var(--status); }
                #widget.has-status #tab:hover { filter: brightness(0.92); }
                #widget.has-status #tab .feedback-label,
                #widget.has-status #tab .icon-bug { display: none; }
                #widget.has-status #tab .status-label { display: inline; }
                #widget.has-status #tab .icon-info { display: block; }

                /* ----- Attention animations (paused while open, dragging or showing the bubble) ----- */
                #widget { --flap-name: flap-y; }
                #widget[data-edge="top"], #widget[data-edge="bottom"] { --flap-name: flap-x; }
                #widget[data-edge="right"] { transform-origin: right center; }
                #widget[data-edge="left"] { transform-origin: left center; }
                #widget[data-edge="top"] { transform-origin: center top; }
                #widget[data-edge="bottom"] { transform-origin: center bottom; }
                #widget.anim-flap { animation: var(--flap-name) 2.6s ease-in-out 0.4s infinite; }
                #widget.anim-wave { animation: wave 3.2s ease-in-out 0.4s infinite; }
                #widget.anim-heartbeat { animation: heartbeat 2.4s ease-in-out 0.4s infinite; }
                #widget.is-open, #widget.dragging, #widget.bubbling, #widget.concealed { animation: none; }

                /* flap: hinged on the screen edge, like a flag catching the wind */
                @keyframes flap-y {
                    0%, 44%, 100% { transform: perspective(220px) rotateY(0deg); }
                    7% { transform: perspective(220px) rotateY(58deg); }
                    15% { transform: perspective(220px) rotateY(8deg); }
                    23% { transform: perspective(220px) rotateY(44deg); }
                    31% { transform: perspective(220px) rotateY(4deg); }
                    38% { transform: perspective(220px) rotateY(18deg); }
                }
                @keyframes flap-x {
                    0%, 44%, 100% { transform: perspective(220px) rotateX(0deg); }
                    7% { transform: perspective(220px) rotateX(58deg); }
                    15% { transform: perspective(220px) rotateX(8deg); }
                    23% { transform: perspective(220px) rotateX(44deg); }
                    31% { transform: perspective(220px) rotateX(4deg); }
                    38% { transform: perspective(220px) rotateX(18deg); }
                }
                /* wave: swings side to side from the edge */
                @keyframes wave {
                    0%, 36%, 100% { rotate: 0deg; }
                    6% { rotate: -14deg; }
                    12% { rotate: 11deg; }
                    18% { rotate: -8deg; }
                    24% { rotate: 5deg; }
                    30% { rotate: -2deg; }
                }
                /* heartbeat: a double thump, growing out from the edge */
                @keyframes heartbeat {
                    0%, 34%, 100% { scale: 1; }
                    6% { scale: 1.16; }
                    12% { scale: 1; }
                    18% { scale: 1.12; }
                    26% { scale: 1; }
                }
                @media (prefers-reduced-motion: reduce) {
                    #widget, #widget.alert #tab { animation: none !important; }
                }

                /* Orientation based on snapped edge */
                #widget[data-edge="right"] #tab,
                #widget[data-edge="left"] #tab { writing-mode: vertical-rl; padding: 1rem 0.5rem; border-radius: 8px 0 0 8px; }
                #widget[data-edge="left"] #tab { transform: rotate(180deg); }
                #widget[data-edge="right"] #tab svg,
                #widget[data-edge="left"] #tab svg { transform: rotate(90deg); }
                #widget[data-edge="top"] #tab { border-radius: 0 0 8px 8px; }
                #widget[data-edge="bottom"] #tab { border-radius: 8px 8px 0 0; }

                /* Optional comic burst, only while an error alert is active. */
                :host([alert-style="pow"]) #widget.alert #tab {
                    border-radius: 0;
                    padding: 1rem 1.15rem;
                    clip-path: polygon(0% 40%, 10% 33%, 3% 20%, 20% 22%, 23% 5%, 36% 15%, 45% 0%, 53% 13%, 67% 3%, 72% 19%, 89% 13%, 87% 30%, 100% 39%, 91% 50%, 100% 62%, 87% 70%, 91% 86%, 73% 82%, 67% 98%, 54% 87%, 44% 100%, 35% 86%, 21% 96%, 19% 79%, 3% 83%, 10% 67%, 0% 60%, 8% 50%);
                }
                :host([alert-style="pow"]) #widget.alert #tab:focus-visible {
                    box-shadow: inset 0 0 0 5px #1f2937;
                    animation: none;
                }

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
                .msg { display: none; margin: 0.75rem 0 0; font-size: 0.8125rem; color: var(--alert); }
                .msg.show { display: block; }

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

                /* ----- Status: speech bubble beside the tab ----- */
                #bubble {
                    position: absolute;
                    width: max-content;
                    max-width: min(240px, calc(100vw - 80px));
                    box-sizing: border-box;
                    padding: 0.55rem 0.8rem;
                    border-radius: 10px;
                    background: var(--bubble-bg);
                    color: white;
                    font-size: 0.8125rem;
                    line-height: 1.35;
                    box-shadow: 0 8px 20px -6px rgba(0,0,0,0.35);
                    cursor: pointer;
                    opacity: 0;
                    visibility: hidden;
                    pointer-events: none;
                    transition: opacity 0.2s, visibility 0.2s;
                }
                #bubble.show { opacity: 1; visibility: visible; pointer-events: auto; }
                #bubble::before { content: ""; position: absolute; width: 10px; height: 10px; background: var(--bubble-bg); transform: rotate(45deg); }
                #widget[data-edge="right"] #bubble { right: calc(100% + 10px); top: 50%; transform: translateY(-50%); }
                #widget[data-edge="left"] #bubble { left: calc(100% + 10px); top: 50%; transform: translateY(-50%); }
                #widget[data-edge="top"] #bubble { top: calc(100% + 10px); left: 50%; transform: translateX(-50%); }
                #widget[data-edge="bottom"] #bubble { bottom: calc(100% + 10px); left: 50%; transform: translateX(-50%); }
                #widget[data-edge="right"] #bubble::before { right: -4px; top: calc(50% - 5px); }
                #widget[data-edge="left"] #bubble::before { left: -4px; top: calc(50% - 5px); }
                #widget[data-edge="top"] #bubble::before { top: -4px; left: calc(50% - 5px); }
                #widget[data-edge="bottom"] #bubble::before { bottom: -4px; left: calc(50% - 5px); }

                /* ----- Status view in the popover ----- */
                #status-state { display: none; }
                #popover.view-status #form-state { display: none; }
                #popover.view-status #status-state { display: block; }
                #s-message { margin: 0 0 1rem; font-size: 0.9375rem; line-height: 1.45; color: var(--text); }
                #s-report { background: #e5e7eb; color: var(--text); }
                #s-report:hover { background: #d1d5db; }
                #s-ok { background: var(--status); color: white; }
                #s-ok:hover { filter: brightness(0.92); }

                /* Success state */
                #success-state { display: none; text-align: center; padding: 1.5rem 0; }
                #success-state svg { width: 48px; height: 48px; fill: #10b981; margin-bottom: 0.5rem; }
                #success-state h3 { margin: 0 0 0.25rem; color: var(--text); }
                #success-state p { margin: 0; font-size: 0.875rem; color: var(--text-muted); }
                #popover.view-success #form-state,
                #popover.view-success #question-state,
                #popover.view-success #status-state { display: none; }
                #popover.view-success #success-state { display: block; }
            </style>

            <div id="widget" data-edge="right">
                <button id="tab" type="button" aria-haspopup="dialog" aria-expanded="false" aria-controls="popover">
                    <span class="icon-bug">${BUG_ICON}</span>
                    <span class="icon-info">${INFO_ICON}</span>
                    <span class="feedback-label">Feedback</span>
                    <span class="question-label">Question</span>
                    <span class="status-label" id="status-label"></span>
                    <span class="alert-label">Beta Bug</span>
                    <span class="badge" id="badge"></span>
                </button>
                <div id="bubble" role="status" aria-live="polite"></div>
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
                        <p id="form-msg" class="msg" role="alert"></p>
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
                        <p id="q-status" class="msg" role="alert"></p>
                        <button id="q-later" class="link-btn" type="button">Not now</button>
                    </div>
                    <div id="status-state">
                        <div class="header">
                            <h3 id="s-title">Heads up</h3>
                            <button class="close-btn" type="button" aria-label="Close">&times;</button>
                        </div>
                        <p id="s-message"></p>
                        <div class="actions">
                            <button id="s-report" type="button">Report a problem</button>
                            <button id="s-ok" type="button">Got it</button>
                        </div>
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
        this.formMsg = $('#form-msg');
        this.questionState = $('#question-state');
        this.qProgress = $('#q-progress');
        this.qText = $('#q-text');
        this.qAnswers = $('#q-answers');
        this.qFree = $('#q-free');
        this.qFreeInput = $('#q-free-input');
        this.qFreeSend = $('#q-free-send');
        this.qStatus = $('#q-status');
        this.qLater = $('#q-later');
        this.statusLabel = $('#status-label');
        this.bubble = $('#bubble');
        this.sTitle = $('#s-title');
        this.sMessage = $('#s-message');
        this.sReport = $('#s-report');
        this.sOk = $('#s-ok');
        this.successTitle = $('#success-title');
        this.successText = $('#success-text');

        this.shadowRoot.querySelectorAll('.close-btn').forEach((btn) => btn.addEventListener('click', () => this.close()));
        // Keyboard activation (pointer clicks are handled by the drag logic).
        this.tab.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.toggle(); }
        });

        // Status bubble: re-show on hover/focus, keep it while the pointer is over it.
        const holdBubble = () => { clearTimeout(this.bubbleTimer); this.showBubble(0); };
        const releaseBubble = () => { clearTimeout(this.bubbleTimer); this.bubbleTimer = setTimeout(() => this.hideBubble(), 400); };
        this.tab.addEventListener('pointerenter', holdBubble);
        this.tab.addEventListener('pointerleave', releaseBubble);
        this.tab.addEventListener('focus', holdBubble);
        this.tab.addEventListener('blur', releaseBubble);
        this.bubble.addEventListener('pointerenter', () => clearTimeout(this.bubbleTimer));
        this.bubble.addEventListener('pointerleave', releaseBubble);
        this.bubble.addEventListener('click', () => this.open('status'));
        this.sOk.addEventListener('click', () => {
            const current = this.activeStatuses[0];
            if (current) this.dismissStatus(current.record);
            this.close();
        });
        this.sReport.addEventListener('click', () => {
            this.open('feedback');
            this.category.value = 'bug';
        });
        this.updateTabState();
    }

    updateTabState() {
        if (!this.widget) return; // not rendered yet; state is applied on connect
        const alerting = this.alertCount > 0;
        const asking = !alerting && this.pendingPolls.length > 0;
        const status = !alerting && !asking ? this.activeStatuses[0] : undefined;
        this.widget.classList.toggle('alert', alerting);
        this.widget.classList.toggle('question', asking);
        this.widget.classList.toggle('has-status', Boolean(status));

        // hide-until-needed: only show the tab when it has something to say, or it's open.
        const needed = alerting || this.pendingPolls.length > 0 || this.activeStatuses.length > 0 || this.isOpen;
        this.widget.classList.toggle('concealed', this.hasAttribute('hide-until-needed') && !needed);

        // Attention animation for the state being shown.
        let anim = 'none';
        if (asking) anim = animationFor(this.pendingPolls[0].rule.attention, 'flap');
        else if (status) anim = animationFor(status.record.attention, 'heartbeat');
        ANIMATIONS.forEach((a) => this.widget.classList.toggle(`anim-${a}`, a !== 'none' && a === anim));

        if (status) {
            this.statusLabel.textContent = status.record.label || 'Heads up';
            if (status.record.color) this.widget.style.setProperty('--status', status.record.color);
            else this.widget.style.removeProperty('--status');
        }

        this.badge.textContent = this.alertCount > 99 ? '99+' : String(this.alertCount);
        let label = 'Send feedback';
        if (alerting) label = `Beta Bug: ${this.alertCount} unexpected error${this.alertCount === 1 ? '' : 's'} captured. Open to report.`;
        else if (asking) label = `Question for you: ${this.pendingPolls[0].poll.q}`;
        else if (status) label = `${status.record.label || 'Heads up'}: ${status.record.message}`;
        this.tab.setAttribute('aria-label', label);

        // Show the bubble when a (different) status comes to the front; hide it when none is shown.
        const shownId = status ? statusId(status.record) : null;
        if (shownId !== this.bubbleStatusId) {
            this.bubbleStatusId = shownId;
            if (shownId) setTimeout(() => this.showBubble(BUBBLE_MS), 450); // after the tab snaps in
            else this.hideBubble();
        }

        // A new error while the feedback form is open switches it to the alert view.
        if (this.isOpen && alerting && this.mode === 'feedback') {
            this.mode = 'alert';
            this.applyMode();
        }
    }

    /** Show the status bubble; ms > 0 auto-hides it after that long. */
    showBubble(ms) {
        const status = this.widget.classList.contains('has-status') && this.activeStatuses[0];
        if (!status || this.isOpen || this.isDragging) return;
        this.bubble.textContent = status.record.message;
        this.bubble.style.margin = '0';
        this.bubble.classList.add('show');
        this.widget.classList.add('bubbling');
        this.keepOnScreen(this.bubble);
        clearTimeout(this.bubbleTimer);
        if (ms > 0) this.bubbleTimer = setTimeout(() => this.hideBubble(), ms);
    }

    hideBubble() {
        clearTimeout(this.bubbleTimer);
        this.bubble?.classList.remove('show');
        this.widget?.classList.remove('bubbling');
    }

    renderStatus() {
        const { record } = this.activeStatuses[0];
        this.sTitle.textContent = record.label || 'Heads up';
        this.sMessage.textContent = record.message;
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
            this.hideBubble();
            this.widget.classList.add('dragging'); // stop the animation so we measure the resting box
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
            // offsetWidth/Height are unaffected by attention animations.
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

    /** Open the popover. Without a mode: error alert, then a question, then a status, then feedback. */
    open(mode) {
        clearTimeout(this.resetTimer);
        clearTimeout(this.autoCloseTimer);
        this.hideBubble();
        let next = mode || (this.alertCount > 0 ? 'alert'
            : this.pendingPolls.length ? 'question'
                : this.activeStatuses.length ? 'status' : 'feedback');
        if (next === 'question' && !this.pendingPolls.length) next = 'feedback';
        if (next === 'status' && !this.activeStatuses.length) next = 'feedback';
        this.mode = next;

        this.popoverEl.classList.remove('view-success');
        this.popoverEl.classList.toggle('view-question', next === 'question');
        this.popoverEl.classList.toggle('view-status', next === 'status');
        this.formMsg.classList.remove('show');
        if (next === 'question') {
            this.questionsAnswered = 0;
            this.renderQuestion();
        } else if (next === 'status') {
            this.renderStatus();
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
        this.keepOnScreen(this.popoverEl);
        const focusTarget = next === 'question' ? this.qAnswers.querySelector('button') || this.qFreeInput
            : next === 'status' ? this.sOk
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
            this.popoverEl.classList.remove('view-success', 'view-question', 'view-status');
            this.formMsg.classList.remove('show');
            this.description.value = '';
        }, 250);
    }

    /** Nudge the popover/bubble back inside the viewport when the tab sits near a corner. */
    keepOnScreen(el) {
        const pad = 8;
        const rect = el.getBoundingClientRect();
        const { width: w, height: h } = viewportSize();
        let dx = 0;
        let dy = 0;
        if (rect.left < pad) dx = pad - rect.left;
        else if (rect.right > w - pad) dx = w - pad - rect.right;
        if (rect.top < pad) dy = pad - rect.top;
        else if (rect.bottom > h - pad) dy = h - pad - rect.bottom;
        el.style.margin = `${dy}px 0 0 ${dx}px`;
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
            ...(this.activeStatuses.length && { status: this.activeStatuses.map((e) => statusId(e.record)) }),
        };
    }

    /** Deliver a payload to the endpoint (or the console in mock mode). Throws on failure. */
    async send(payload) {
        try {
            if (this.mock) {
                console.log(`🚀 Beta Bug ${payload.kind} (mock):`, JSON.stringify(payload, null, 2));
                await new Promise((r) => setTimeout(r, 400));
            } else {
                const url = this.api ? this.apiUrl(payload.kind === 'poll' ? 'rpc/poll_response' : 'rpc/report') : this.endpoint;
                const response = await fetch(url, {
                    method: 'POST',
                    headers: this.api ? this.apiHeaders(true) : { 'Content-Type': 'application/json' },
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
            app: this.app,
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
        this.formMsg.classList.remove('show');

        try {
            await this.send(payload);
            // Delivered: these errors are reported, so don't resend them.
            this.errorBuffer = [];
            this.alertCount = 0;
            this.updateTabState();
            this.showSuccess('Thank you!', 'Your feedback has been submitted successfully.', 2500);
        } catch {
            this.formMsg.textContent = "Couldn't send the report. Please try again.";
            this.formMsg.classList.add('show');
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
            app: this.app,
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
