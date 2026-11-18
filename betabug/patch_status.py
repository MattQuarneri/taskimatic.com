import re, sys
p = sys.argv[1]
s = open(p).read()
def rep(old, new):
    global s
    n = s.count(old)
    assert n == 1, (n, old[:120])
    s = s.replace(old, new)

# ---------------- Header docs ----------------
start = s.index('/**\n * <beta-bug>')
end = s.index('const MAX_ERRORS')
s = s[:start] + '''/**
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
 *   endpoint  URL to POST reports and poll answers to (default "/bugreport"). Payloads carry
 *             `kind: "report"` or `kind: "poll"`.
 *   mock      If present, payloads are logged to the console instead of POSTed.
 *   edge      Initial edge: right (default) | left | top | bottom.
 *   config    URL of the config file, e.g. "./betabug.json".
 *   hide-until-needed
 *             If present, the tab stays hidden until it has something to say: a captured error,
 *             a pending poll question, an active status, or the popover being opened
 *             (automatically or via open()). It hides again once all of those are handled.
 *
 * Config file:
 *   {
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
 *   setConfig(config)      Provide config directly instead of via the `config` attribute.
 *   loadConfig(url)        Fetch and apply a config file.
 *   resetMemory()          Forget answered/seen/snoozed polls and dismissed statuses on this
 *                          browser (handy for testing).
 *   open(mode) / close()   Show or hide the popover; mode = 'feedback' | 'alert' | 'question' | 'status'.
 *   shouldCapture(message) Override to filter which console errors are captured.
 *
 * Events (bubbling, composed):
 *   beta-bug-sent    detail: payload — report or poll answer delivered.
 *   beta-bug-failed  detail: { payload, error } — delivery failed.
 */

''' + s[end:]

rep("""const STORE = { answered: 'beta_polls_answered', seen: 'beta_polls_seen', snoozed: 'beta_polls_snoozed' };""",
"""const ANIMATIONS = ['flap', 'wave', 'heartbeat', 'none'];
const BUBBLE_MS = 8000;
const STORE = {
    answered: 'beta_polls_answered',
    seen: 'beta_polls_seen',
    snoozed: 'beta_polls_snoozed',
    statusDismissed: 'beta_status_dismissed',
};""")

rep("""const CHECK_ICON =""", """const INFO_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z"/></svg>';
const CHECK_ICON =""")

rep("""const ruleKey = (rule) =>""", """const statusId = (record) => String(record.id ?? record.message);
/** A valid animation name, or the fallback (covers "show", "show_at_first_view" and unset). */
const animationFor = (attention, fallback) => (ANIMATIONS.includes(attention) ? attention : fallback);
const ruleKey = (rule) =>""")

# ---------------- State ----------------
rep("""    static get observedAttributes() { return ['polls', 'hide-until-needed']; }""",
    """    static get observedAttributes() { return ['config', 'hide-until-needed']; }""")
rep("""        this.pollRules = null;   // null until rules are loaded
        this.pendingPolls = [];  // [{ rule, poll, source: 'url'|'event', data }]
        this.earlyEvents = [];   // trigger() calls made before rules were loaded
""", """        this.pollRules = null;   // null until config is loaded
        this.statusRules = [];
        this.pendingPolls = [];  // [{ rule, poll, source: 'url'|'event', data }]
        this.activeStatuses = []; // [{ record, source: 'url'|'event'|'api' }]
        this.earlyEvents = [];   // trigger() calls made before config was loaded
""")

rep("""        if (this.hasAttribute('polls')) this.loadPolls(this.getAttribute('polls'));
        else if (this.pollRules) this.checkUrl();""",
"""        if (this.hasAttribute('config')) this.loadConfig(this.getAttribute('config'));
        else if (this.pollRules) this.checkUrl();""")
rep("""        if (name === 'polls' && this.widget && oldValue !== value) this.loadPolls(value);""",
    """        if (name === 'config' && this.widget && oldValue !== value) this.loadConfig(value);""")

# ---------------- Config / polls / status logic ----------------
start = s.index('    // ---------- Polls ----------')
end = s.index('    installLocationHooks() {')
s = s[:start] + '''    // ---------- Config: polls & statuses ----------

    async loadConfig(url) {
        if (!url) { this.setConfig({}); return; }
        try {
            const response = await fetch(url, { cache: 'no-cache' });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            this.setConfig(await response.json());
        } catch (err) {
            console.warn(`Beta Bug: couldn't load config from ${url}:`, err);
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
        this.pendingPolls = this.pendingPolls.filter((entry) => this.pollRules.includes(entry.rule));
        this.activeStatuses = this.activeStatuses.filter((e) => e.source === 'api' || this.statusRules.includes(e.record));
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

''' + s[end:]

rep("""    /** Re-evaluate URL rules against the current location. */
    checkUrl() {
        if (!this.pollRules || !this.widget) return;
        // Forget page-specific questions once the user has left that page.
        const before = this.pendingPolls.length;
        this.pendingPolls = this.pendingPolls.filter((entry) => entry.source !== 'url' || urlMatches(entry.rule.url));
        if (this.pendingPolls.length !== before) this.onPendingChanged();
        this.enqueue(this.pollRules.filter((r) => r.url && !r.event && urlMatches(r.url)), 'url');
    }""", """    /** Re-evaluate URL rules against the current location. */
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
    }""")

rep("""            const attention = rule.attention || 'wave';""", """            const attention = rule.attention || 'flap';""")

# ---------------- CSS ----------------
rep("""                    --question-soft: #fdf2f8;
""", """                    --question-soft: #fdf2f8;
                    --status: #d97706;
                    --bubble-bg: #111827;
""")
rep("""                #tab .alert-label, #tab .question-label, #tab .badge { display: none; }""",
    """                #tab .alert-label, #tab .question-label, #tab .status-label, #tab .badge, #tab .icon-info { display: none; }""")

start = s.index('                /* Pending poll: pink "Question" that flaps while closed */')
end = s.index('                /* Orientation based on snapped edge */')
s = s[:start] + '''                /* Pending poll: pink "Question" */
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

''' + s[end:]

rep("""                .status { display: none; margin: 0.75rem 0 0; font-size: 0.8125rem; color: var(--alert); }
                .status.show { display: block; }""",
"""                .msg { display: none; margin: 0.75rem 0 0; font-size: 0.8125rem; color: var(--alert); }
                .msg.show { display: block; }""")

rep("""                /* Success state */
                #success-state { display: none;""", """                /* ----- Status: speech bubble beside the tab ----- */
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
                #success-state { display: none;""")
rep("""                #popover.view-success #form-state,
                #popover.view-success #question-state { display: none; }""",
"""                #popover.view-success #form-state,
                #popover.view-success #question-state,
                #popover.view-success #status-state { display: none; }""")

# ---------------- Markup ----------------
rep("""                    ${BUG_ICON}
                    <span class="feedback-label">Feedback</span>
                    <span class="question-label">Question</span>""",
"""                    <span class="icon-bug">${BUG_ICON}</span>
                    <span class="icon-info">${INFO_ICON}</span>
                    <span class="feedback-label">Feedback</span>
                    <span class="question-label">Question</span>
                    <span class="status-label" id="status-label"></span>""")
rep("""                <div id="popover" role="dialog" aria-labelledby="title">""",
"""                <div id="bubble" role="status" aria-live="polite"></div>
                <div id="popover" role="dialog" aria-labelledby="title">""")
rep("""                        <p id="status" class="status" role="alert"></p>""",
    """                        <p id="form-msg" class="msg" role="alert"></p>""")
rep("""                        <p id="q-status" class="status" role="alert"></p>""",
    """                        <p id="q-status" class="msg" role="alert"></p>""")
rep("""                    <div id="success-state" role="status">""", """                    <div id="status-state">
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
                    <div id="success-state" role="status">""")

# icon spans: keep svg sizing working (span wrapper)
rep("""                #tab svg { width: 16px; height: 16px; fill: currentColor; flex: none; }""",
    """                #tab svg { width: 16px; height: 16px; fill: currentColor; flex: none; display: block; }
                #tab .icon-bug, #tab .icon-info { display: block; flex: none; line-height: 0; }""")
# the generic hide rule must beat the display:block above -> order matters; re-assert after
rep("""                #tab .alert-label, #tab .question-label, #tab .status-label, #tab .badge, #tab .icon-info { display: none; }""",
    """                #tab .alert-label, #tab .question-label, #tab .status-label, #tab .badge, #tab span.icon-info { display: none; }""")

# ---------------- Elements ----------------
rep("""        this.status = $('#status');""", """        this.formMsg = $('#form-msg');""")
rep("""        this.successTitle = $('#success-title');""", """        this.statusLabel = $('#status-label');
        this.bubble = $('#bubble');
        this.sTitle = $('#s-title');
        this.sMessage = $('#s-message');
        this.sReport = $('#s-report');
        this.sOk = $('#s-ok');
        this.successTitle = $('#success-title');""")
s = s.replace('this.status.classList', 'this.formMsg.classList').replace('this.status.textContent', 'this.formMsg.textContent')
assert 'this.status.' not in s

rep("""        this.tab.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.toggle(); }
        });
        this.updateTabState();""", """        this.tab.addEventListener('keydown', (e) => {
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
        this.updateTabState();""")

# ---------------- updateTabState ----------------
start = s.index('    updateTabState() {')
end = s.index('    /** Switch the report form')
s = s[:start] + '''    updateTabState() {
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

''' + s[end:]

# ---------------- Drag: hide bubble ----------------
rep("""            this.widget.classList.add('dragging'); // stop the flap so we measure the resting box""",
    """            this.hideBubble();
            this.widget.classList.add('dragging'); // stop the animation so we measure the resting box""")
rep("""            // offsetWidth/Height are unaffected by the flap rotation.""",
    """            // offsetWidth/Height are unaffected by attention animations.""")

# ---------------- open / close ----------------
rep("""    /** Open the popover. Without a mode: error alert first, then a pending question, then feedback. */
    open(mode) {
        clearTimeout(this.resetTimer);
        clearTimeout(this.autoCloseTimer);
        let next = mode || (this.alertCount > 0 ? 'alert' : this.pendingPolls.length ? 'question' : 'feedback');
        if (next === 'question' && !this.pendingPolls.length) next = 'feedback';
        this.mode = next;

        this.popoverEl.classList.remove('view-success');
        this.popoverEl.classList.toggle('view-question', next === 'question');
        this.formMsg.classList.remove('show');
        if (next === 'question') {
            this.questionsAnswered = 0;
            this.renderQuestion();
        } else {""", """    /** Open the popover. Without a mode: error alert, then a question, then a status, then feedback. */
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
        } else {""")
rep("""        this.keepPopoverOnScreen();
        const focusTarget = next === 'question'
            ? this.qAnswers.querySelector('button') || this.qFreeInput
            : this.description;""", """        this.keepOnScreen(this.popoverEl);
        const focusTarget = next === 'question' ? this.qAnswers.querySelector('button') || this.qFreeInput
            : next === 'status' ? this.sOk
                : this.description;""")
rep("""            this.popoverEl.classList.remove('view-success', 'view-question');""",
    """            this.popoverEl.classList.remove('view-success', 'view-question', 'view-status');""")
rep("""    /** Nudge the popover back inside the viewport when the tab sits near a corner. */
    keepPopoverOnScreen() {
        const pad = 8;
        const rect = this.popoverEl.getBoundingClientRect();""", """    /** Nudge the popover/bubble back inside the viewport when the tab sits near a corner. */
    keepOnScreen(el) {
        const pad = 8;
        const rect = el.getBoundingClientRect();""")
rep("""        this.popoverEl.style.margin = `${dy}px 0 0 ${dx}px`;""", """        el.style.margin = `${dy}px 0 0 ${dx}px`;""")

# ---------------- context ----------------
rep("""            viewport: { width: window.innerWidth, height: window.innerHeight },
            timestamp: new Date().toISOString(),
        };""", """            viewport: { width: window.innerWidth, height: window.innerHeight },
            timestamp: new Date().toISOString(),
            ...(this.activeStatuses.length && { status: this.activeStatuses.map((e) => statusId(e.record)) }),
        };""")

open(p, 'w').write(s)
print('patched')
