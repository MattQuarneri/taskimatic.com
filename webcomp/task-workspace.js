import { openAgentToolbench } from './agent-toolbench.js';
import { APP_VERSION, TIMER_ACTORS, cloneValue, uid, nowISO, cleanString, canonicalType, setText, durationCache, currentDay, invalidateDurationCache, completedDurationsTodayForTask, normalizeTask, isActiveTask, parseQuickTask, durationForTask, durationTodayForTask, formatDuration, formatProtectTime, colorFor } from '../js/task-model.js';
import { WorkspaceLiveModel } from '../js/workspace-live-model.js';
import { TaskRepository } from '../js/task-repository.js';
import { downloadBlob } from '../js/download.js';
import { installLockInControls } from './lock-in-controls.js';
import { WORKSPACE_COLLECTIONS, normalizeAssociations, normalizePlanningRecord, normalizeAgent, agentTaskReferences, normalizeWorkspaceSnapshot, validateWorkspaceLinks, planningAssociations } from '../js/task-planning-model.js';
import { installSearcherElement } from './searcher-element.js';
import { downloadPortableApp } from '../js/portable-app.js';
import { fileRepo } from '../js/file-repo.js';
import { fileAssociationName } from '../js/file-associations.js';
import { createZip, readZip } from '../js/file-zip.js';
import { createTaskToolRegistry } from '../js/task-tools.js';

class TaskWorkspace extends HTMLElement {
    constructor() {
        super();
        this.tools = createTaskToolRegistry(async () => { await this.ready; return this; });
        this.repository = new TaskRepository();
        this.liveModel = new WorkspaceLiveModel();
        this._unsubscribePlanning = null;
        this.pendingPlanningCreates = new Map();
        this.tasks = [];
        this.todayTaskColors = new Map();
        this.plans = [];
        this.wants = [];
        this.goals = [];
        this.agents = [];
        this.taskEditorTabs = new Map();
        this.taskCompactTabs = new Map();
        this.planningTabs = new Map();
        this.mainView = 'tasks';
        this.planningSearch = { plans: '', goals: '', wants: '' };
        this.statusFilter = 'open';
        this.associationFilter = null;
        this.planFilter = null;
        this.search = '';
        this.sortKey = 'default';
        this.sortDir = 'asc';
        this.tablePreferences = { enabled: false, layout: 'table', presets: [], selected: null };
        try {
            const saved = JSON.parse(localStorage.getItem('taskimatic-table-preferences') || 'null');
            if (saved) {
                this.tablePreferences.enabled = saved.enabled === true;
                this.tablePreferences.layout = saved.layout === 'tree' ? 'tree' : 'table';
                this.tablePreferences.presets = Array.isArray(saved.presets) ? saved.presets.filter(item =>
                    typeof item?.name === 'string' && item.name.trim() && Array.isArray(item.order)
                    && item.order.every(type => typeof type === 'string')).map(item => ({
                        name: cleanString(item.name, 80), order: [...new Set(item.order.map(canonicalType).filter(Boolean))]
                    })) : [];
                this.tablePreferences.selected = this.tablePreferences.presets.some(item => item.name === saved.selected) ? saved.selected : null;
            }
        } catch (error) { /* Preferences are optional when storage is unavailable. */ }
        this.tableReturnTaskId = null;
        this.taskTable = document.createElement('task-table');
        this.ready = new Promise((resolve, reject) => { this.resolveReady = resolve; this.rejectReady = reject; });
        this.ready.catch(() => {}); // Consumers still observe rejection without a startup unhandled-rejection.
        this.timerTick = null;
        this.lastClockTickAt = 0;
        this.lastMainClockMinute = -1;
        this.lastMainClockDay = '';
        this.mainClockActive = null;
        this.todayStatsCache = { dayKey: '', version: -1, human: 0, agent: 0 };
        this.pipWindow = null;
        this.pipTab = 'open';
        this.pipSearch = '';
        this.pipOnNow = false;
        this.pipClockElements = new Map();
        this.collapsedAssociationTypes = new Set();
        this.activeDrawer = null;
        this.todayTabDrag = null;
        this.suppressTodayTabClick = false;
        this.todayTabTop = 86;
        try {
            const savedTop = localStorage.getItem('taskimatic-today-tab-top');
            if (savedTop !== null && Number.isFinite(Number(savedTop))) this.todayTabTop = Number(savedTop);
        } catch (error) { /* Position is optional when storage is unavailable. */ }
        this.protectPlan = 'no';
        try {
            const savedPlan = localStorage.getItem('taskimatic-protect-plan');
            if (['no', 'now', 'sprint', 'focus', 'flow'].includes(savedPlan)) this.protectPlan = savedPlan;
        } catch (error) { /* Storage is optional. */ }
        this.protectTaskId = null;
        this.protectIsPaused = false;
        this.protectAccumulatedSeconds = 0;
        this.protectSessionStartedAt = null;
        this.protectTargetSeconds = 1320;
        this.protectTimerInterval = null;
        this.lockInEnabled = false;
        try {
            const savedLockIn = localStorage.getItem('taskimatic-lock-in-enabled');
            this.lockInEnabled = savedLockIn === null ? this.protectPlan !== 'no' : savedLockIn === 'true';
        } catch (error) { /* Storage is optional. */ }
        this.lockInPillPos = null;
        try {
            const savedPillPos = JSON.parse(localStorage.getItem('taskimatic-lock-in-pill-pos') || 'null');
            if (savedPillPos && Number.isFinite(savedPillPos.x) && Number.isFinite(savedPillPos.y)) this.lockInPillPos = savedPillPos;
        } catch (error) { /* Position is optional when storage is unavailable. */ }
        this.lockInPillDrag = null;
        this.suppressLockInPillClick = false;
        this.handleResize = () => {
            this.positionTodayTab(this.todayTabTop);
            this.positionBrandHelp();
            this.positionLockInPill();
            this.sizeWorkspace();
        };
        this.handlePillScroll = () => { if (!this.lockInPillPos) this.positionLockInPill(); };
        this.handleCaptureScroll = () => this.collapseCaptureCards();
        this.handleClockStateChange = () => this.syncClock();
        this.handleHashChange = () => {
            const association = this.associationFromHash();
            const unchanged = (association?.type ?? null) === (this.associationFilter?.type ?? null)
                && (association?.value ?? null) === (this.associationFilter?.value ?? null);
            if (unchanged) return;
            this.associationFilter = association;
            this.renderAll();
        };
        this.handleGlobalKeyDown = (event) => {
            if (event.key === 'Escape') {
                if (this.protectTaskId && this.querySelector('#protect-modal')?.classList.contains('is-open')) {
                    this.stopProtectModal();
                    return;
                }
                if (this.activeDrawer) {
                    this.closeDrawers();
                }
            }
        };
    }

    connectedCallback() {
        this.subscribePlanningModel();
        if (this.dataset.mounted) return;
        this.dataset.mounted = 'true';
        this.renderShell();
        this.initFontScale();
        this.bindEvents();
        window.addEventListener('resize', this.handleResize);
        window.visualViewport?.addEventListener('resize', this.handleResize);
        this.workspaceResizeObserver = new ResizeObserver(() => this.sizeWorkspace());
        this.workspaceResizeObserver.observe(this.querySelector('.topbar'));
        this.workspaceResizeObserver.observe(this.querySelector('.workspace-tabs'));
        this.workspaceResizeObserver.observe(this.querySelector('.nav-list'));
        window.addEventListener('scroll', this.handlePillScroll, { passive: true });
        this.pillResizeObserver = new ResizeObserver(() => this.positionLockInPill());
        this.pillResizeObserver.observe(this.querySelector('.topbar'));
        this.pillResizeObserver.observe(this.querySelector('#lock-in-pill'));
        window.addEventListener('focus', this.handleClockStateChange);
        window.addEventListener('blur', this.handleClockStateChange);
        window.addEventListener('hashchange', this.handleHashChange);
        window.addEventListener('keydown', this.handleGlobalKeyDown);
        document.addEventListener('visibilitychange', this.handleClockStateChange);
        this.initialize().catch(error => {
            this.rejectReady(error);
            console.error('Taskimatic could not initialize its workspace.', error);
            const label = this.querySelector('.storage-label');
            if (label) label.textContent = error.message;
            document.dispatchEvent(new CustomEvent('taskimatic:error', { detail: { message: error.message } }));
        });
    }

    disconnectedCallback() {
        this._unsubscribePlanning?.();
        this._unsubscribePlanning = null;
        this.pillResizeObserver?.disconnect();
        this.workspaceResizeObserver?.disconnect();
        window.visualViewport?.removeEventListener('resize', this.handleResize);
        window.removeEventListener('scroll', this.handlePillScroll);
        window.removeEventListener('scroll', this.handleCaptureScroll, true);
        clearTimeout(this.timerTick);
        if (this.protectTimerInterval) {
            clearInterval(this.protectTimerInterval);
            this.protectTimerInterval = null;
        }
        window.removeEventListener('resize', this.handleResize);
        window.removeEventListener('focus', this.handleClockStateChange);
        window.removeEventListener('blur', this.handleClockStateChange);
        window.removeEventListener('hashchange', this.handleHashChange);
        window.removeEventListener('keydown', this.handleGlobalKeyDown);
        document.removeEventListener('visibilitychange', this.handleClockStateChange);
    }

    async initialize() {
        await this.repository.init();
        const [tasks, plans, goals, wants, agents] = await Promise.all(WORKSPACE_COLLECTIONS.map(kind => this.repository.all(kind)));
        this.tasks = tasks.map(normalizeTask);
        this.plans = plans.map(record => normalizePlanningRecord('plans', record));
        this.goals = goals.map(record => normalizePlanningRecord('goals', record));
        this.wants = wants.map(record => normalizePlanningRecord('wants', record));
        this.agents = agents.map(normalizeAgent);
        this.associationFilter = this.associationFromHash();
        invalidateDurationCache();
        this.querySelector('backup-tracker').initializeData(WORKSPACE_COLLECTIONS.some(kind => this[kind].length > 0));
        this.querySelector('.storage-state').dataset.mode = this.repository.mode;
        this.querySelector('.storage-label').textContent = this.repository.mode === 'memory' ? t('ui.text.sessionOnly') : this.repository.mode === 'opfs' ? t('ui.text.savedLocallyOPFS') : t('ui.text.savedLocallyIndexedDB');
        this.renderAll();
        this.resolveReady(this);
        document.dispatchEvent(new CustomEvent('taskimatic:ready', { detail: { version: APP_VERSION, storage: this.repository.mode } }));
        this.syncClock();
    }

    hasRunningTimers() {
        return this.tasks.some((task) => TIMER_ACTORS.some((actor) => task.activeTimers?.[actor]));
    }

    isMainFocused() {
        return document.visibilityState === 'visible' && document.hasFocus();
    }

    isPipFocused() {
        return Boolean(this.pipWindow && !this.pipWindow.closed && this.pipWindow.document.hasFocus());
    }

    syncClock(updateNow = true) {
        clearTimeout(this.timerTick);
        this.timerTick = null;
        const mainFocused = this.isMainFocused();
        if (mainFocused !== this.mainClockActive) {
            this.mainClockActive = mainFocused;
            this.querySelectorAll('task-item').forEach((item) => item.toggleAttribute('clock-active', mainFocused));
        }
        if (!this.isConnected || (!mainFocused && !this.isPipFocused())) return;

        const now = Date.now();
        if (updateNow && now - this.lastClockTickAt >= 1000) this.clockTick(now);
        const interval = this.hasRunningTimers() ? 1000 : 60000;
        const elapsed = Date.now() - this.lastClockTickAt;
        const delay = this.lastClockTickAt ? Math.max(50, interval - elapsed) : interval;
        this.timerTick = setTimeout(() => {
            this.timerTick = null;
            if (!this.isMainFocused() && !this.isPipFocused()) return;
            this.clockTick(Date.now());
            this.syncClock(false);
        }, delay);
    }

    clockTick(now = Date.now()) {
        this.lastClockTickAt = now;
        const hasRunningTimers = this.hasRunningTimers();
        if (this.isMainFocused()) {
            const { key: dayKey } = currentDay(now);
            const minute = Math.floor(now / 60000);
            const minuteChanged = minute !== this.lastMainClockMinute;
            const dayChanged = dayKey !== this.lastMainClockDay;
            const selector = minuteChanged ? 'task-item' : 'task-item[data-running="true"]';
            this.querySelectorAll(selector).forEach((item) => item.updateClock(now));
            if (hasRunningTimers || dayChanged) this.renderStats(now);
            if ((hasRunningTimers && minuteChanged) || dayChanged) {
                this.querySelector('task-visualization').tasks = this.tasks;
            }
            if (dayChanged) {
                const today = new Date(now);
                const dateStamp = this.querySelector('.date-stamp');
                if (dateStamp?.dataset.day !== dayKey) {
                    dateStamp.replaceChildren(
                        today.toLocaleDateString(window.i18n.currentLang, { weekday: 'long' }),
                        document.createElement('br'),
                        today.toLocaleDateString(window.i18n.currentLang, { month: 'long', day: 'numeric', year: 'numeric' })
                    );
                    dateStamp.dataset.day = dayKey;
                }
            }
            this.lastMainClockMinute = minute;
            this.lastMainClockDay = dayKey;
        }
        if (this.isPipFocused()) this.updatePipClocks(now);
    }

    renderShell() {
        const today = new Date();
        const dayKey = currentDay(today.getTime()).key;
        this.innerHTML = `
            <header class="topbar">
                <div class="brand">
                    <button type="button" class="brand-mark" popovertarget="brand-help" aria-label="${escapeHTML(t('ui.text.helpAndContactTaskimatic'))}" title="${escapeHTML(t('ui.text.questions'))}">+@$<</button>
                    <div class="brand-help" id="brand-help" popover aria-label="${escapeHTML(t('ui.text.helpAndContact'))}">
                        <p><strong>${escapeHTML(t('ui.text.questionProblemSuggestion'))}</strong><br>
                        ${escapeHTML(t('ui.text.email'))} <a href="mailto:bot@taskimatic.com">${escapeHTML(t('ui.text.botTaskimaticCom'))}</a></p>
                        <p>${escapeHTML(t('ui.text.weHopeTaskimaticHelpsYouGetMoreDone'))}</p>
                        <small><a href="https://mentic.com" target="_blank">${escapeHTML(t('ui.text.broughtYouByMENTICCognitiveSystems'))}</a></small>
                    </div>
                    <div id="brand-tag"><div class="brand-name">${escapeHTML(t('ui.text.taskimatic'))}</div><div class="brand-sub">${escapeHTML(t('ui.text.localWorkLedger'))}</div></div>
                </div>
                <div class="top-actions">
                    <task-guide></task-guide>
                    <div class="storage-state" data-mode="indexeddb" title="${escapeHTML(t('ui.text.yourWorkspaceIsStoredInThisBrowser'))}">
                        <span class="storage-dot"></span><span class="storage-label">${escapeHTML(t('ui.text.openingStorage'))}</span>
                    </div>
                    <backup-tracker class="backup-action-pair" storage-key="taskimatic:backuptracker" change-event="taskimatic:change">
                        <button slot="before-button" class="import-action" type="button">${escapeHTML(t('ui.text.importData'))}</button>
                        <button slot="action" data-backup-action class="export-action" type="button">${escapeHTML(t('ui.text.exportData'))}</button>
                    </backup-tracker>
                    <input class="import-input" type="file" accept=".json,application/json,.zip,application/zip" hidden>
                    <dialog class="data-transfer-dialog" aria-labelledby="data-transfer-title">
                        <h2 id="data-transfer-title"></h2>
                        <label><input class="include-associated-files" type="checkbox" aria-describedby="data-transfer-hint"> ${escapeHTML(t('ui.text.includeAssociatedFiles'))}</label>
                        <p id="data-transfer-hint" class="data-transfer-hint" aria-live="polite">${escapeHTML(t('ui.text.jsonDataFileHint'))}</p>
                        <div class="data-transfer-actions">
                            <button class="data-transfer-cancel" type="button">${escapeHTML(t('ui.text.cancel'))}</button>
                            <button class="data-transfer-ok" type="button">${escapeHTML(t('ui.text.ok'))}</button>
                        </div>
                    </dialog>
                    <dialog class="data-transfer-dialog clear-data-dialog" aria-labelledby="clear-data-message">
                        <p id="clear-data-message">${escapeHTML(t('ui.text.clearAllDataConfirm'))}</p>
                        <div class="data-transfer-actions">
                            <button class="clear-data-no" type="button">${escapeHTML(t('ui.text.no'))}</button>
                            <button class="clear-data-yes" type="button">${escapeHTML(t('ui.text.yes'))}</button>
                        </div>
                    </dialog>
                    <div class="app-action-pair">
                        <button class="pip-action" type="button" aria-pressed="false" title="${escapeHTML(t('ui.text.openAnAlwaysOnTopTaskWindow'))}">${escapeHTML(t('ui.text.miniMe'))}</button>
                        <button class="download-action primary" type="button">${escapeHTML(t('ui.text.downloadApp'))}</button>
                    </div>
                    <div class="settings-menu-container">
                        <button class="settings-button" type="button" aria-label="${escapeHTML(t('ui.text.settings'))}" aria-expanded="false" aria-haspopup="true" title="${escapeHTML(t('ui.text.settings'))}">
                            <svg class="gear-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                                <circle cx="12" cy="12" r="3"></circle>
                                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
                            </svg>
                        </button>
                        <div class="settings-dropdown" hidden>
                            <div class="settings-row"><button class="agent-tools-action" type="button">Agent Tools</button></div>
                            <details class="settings-row"><summary>Sync All</summary><task-sync-controls></task-sync-controls></details>
                            <div class="settings-row">
                                <label class="settings-label" for="settings-language-picker">${escapeHTML(t('ui.text.language'))}</label>
                                <select id="settings-language-picker" class="language-picker" aria-label="${escapeHTML(t('ui.text.language'))}">
                                    ${window.i18n.getAvailableLanguages().map(lang => `<option value="${escapeHTML(lang)}" ${lang === window.i18n.currentLang ? 'selected' : ''}>${escapeHTML(window.i18n.languages[lang].Lang)}</option>`).join('')}
                                </select>
                            </div>
                            <div class="settings-row"><button class="clear-data-action" type="button">${escapeHTML(t('ui.text.clearAllData'))}</button></div>
                            <div class="settings-row">
                                <span class="settings-label">${escapeHTML(t('ui.text.fontSize'))}</span>
                                <div class="font-size-controls">
                                    <button type="button" class="font-size-btn font-size-dec" aria-label="${escapeHTML(t('ui.text.decreaseFontSize'))}" title="Smaller text">−</button>
                                    <span class="font-size-indicator" aria-live="polite">100%</span>
                                    <button type="button" class="font-size-btn font-size-inc" aria-label="${escapeHTML(t('ui.text.increaseFontSize'))}" title="Larger text">+</button>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </header>
            <div class="app-grid">
                <aside class="rail" aria-label="${escapeHTML(t('ui.text.taskViewsAndAssociations'))}">
                    <div class="rail-sticky">
                        <div class="eyebrow rail-eyebrow">${escapeHTML(t('ui.text.views'))}</div>
                        <nav class="nav-list" aria-label="${escapeHTML(t('ui.text.taskViews'))}">
                            <div class="association-filter-pills" hidden></div>
                            <button class="nav-button" type="button" data-status="active"><span>${escapeHTML(t('ui.text.active'))}</span><span class="nav-count" data-count="active">0</span></button>
                            <button class="nav-button active" type="button" data-status="open"><span>${escapeHTML(t('ui.text.planned'))}</span><span class="nav-count" data-count="open">0</span></button>
                            <button class="nav-button" type="button" data-status="tabled"><span>${escapeHTML(t('ui.text.tabled'))}</span><span class="nav-count" data-count="tabled">0</span></button>
                            <button class="nav-button" type="button" data-status="all"><span>${escapeHTML(t('ui.text.all'))}</span><span class="nav-count" data-count="all">0</span></button>
                            <button class="nav-button" type="button" data-status="done"><span>${escapeHTML(t('ui.text.completed'))}</span><span class="nav-count" data-count="done">0</span></button>
                        </nav>
                        <hr class="rail-rule">
                        <div class="association-drawer" id="associations-drawer">
                            <div class="drawer-header">
                                <div class="eyebrow">${escapeHTML(t('ui.text.associations'))}</div>
                                <button type="button" class="drawer-close" id="associations-close" aria-label="${escapeHTML(t('ui.text.closeAssociations'))}">✕</button>
                            </div>
                            <details class="association-group" id="plans-nav" open>
                                <summary class="association-summary" aria-label="${escapeHTML(t('ui.text.togglePlansList'))}">
                                    <div class="association-summary-left">
                                        <span class="association-caret" aria-hidden="true">▶</span>
                                        <span class="association-type-label">${escapeHTML(t('ui.text.plans'))}</span>
                                    </div>
                                    <span class="nav-count" data-plans-count>0</span>
                                </summary>
                                <div class="association-tree-children plans-list" role="group" aria-label="${escapeHTML(t('ui.text.plans'))}"></div>
                            </details>
                            <div class="association-nav" role="tree" aria-label="${escapeHTML(t('ui.text.taskAssociationsTree'))}"></div>
                        </div>
                    </div>
                </aside>
                <main class="main-column">
                    <nav class="workspace-tabs" role="tablist" aria-label="${escapeHTML(t('ui.text.workspace'))}">
                        ${['times', 'tasks', 'plans', 'goals', 'wants'].map(kind => `<button class="workspace-tab" id="${kind}-tab" type="button" role="tab" aria-controls="${kind}-view" aria-selected="${kind === 'tasks'}" tabindex="${kind === 'tasks' ? '0' : '-1'}" data-view="${kind}">${escapeHTML(kind === 'times' ? 'Times' : uiLabel(kind, true))}<span class="nav-count" data-workspace-count="${kind}">0</span></button>`).join('')}
                    </nav>
                    <section id="times-view" role="tabpanel" aria-labelledby="times-tab" hidden>
                        <div id="times-columns">
                            <task-sort-controls class="today-sort" aria-label="${escapeHTML(t('ui.text.sortTodayTasks'))}"></task-sort-controls>
                            <task-time-connector id="times-connector" render-target="#times-calendar-render-target"></task-time-connector>
                        </div>
                        <div id="times-calendar-render-target" class="times-calendar-render-target"></div>
                    </section>
                    <section id="tasks-view" role="tabpanel" aria-labelledby="tasks-tab">
                    <button class="capture-open" type="button" data-capture-open="tasks" aria-controls="tasks-capture" hidden>${escapeHTML(t('ui.text.newValue', { value7: uiLabel('task', true) }))}</button>
                    <div class="capture-region" id="tasks-capture">
                    <div class="welcome-row">
                        <div><div class="eyebrow">${escapeHTML(t('ui.text.yourWorkbench'))}</div><h1>${escapeHTML(t('ui.text.whatNeedsDoing'))}</h1></div>
                        <div class="date-stamp" data-day="${dayKey}">${today.toLocaleDateString(window.i18n.currentLang, { weekday: 'long' })}<br>${today.toLocaleDateString(window.i18n.currentLang, { month: 'long', day: 'numeric', year: 'numeric' })}</div>
                    </div>
                    <section class="capture-card" aria-label="${escapeHTML(t('ui.text.quickAddTask'))}">
                        <form class="capture-form">
                            <input class="capture-input" name="task" maxlength="1000" autocomplete="off" placeholder="${escapeHTML(t('ui.text.addATaskAndPressEnter'))}" aria-label="${escapeHTML(t('ui.text.newTaskText'))}">
                            <button class="add-button" type="submit">${escapeHTML(t('ui.text.addTask'))} <span aria-hidden="true">↵</span></button>
                        </form>
                        <div class="capture-help">${escapeHTML(t('ui.text.tagAsYouType'))} <code>${escapeHTML(t('ui.text.projectWebsite'))}</code> <code>${escapeHTML(t('ui.text.clientNorthWind'))}</code></div>
                    </section>
                    </div>
                    <div class="list-toolbar">
                        <div class="list-heading"><h2>${escapeHTML(t('ui.text.plannedTasks'))}</h2><span class="list-count">${escapeHTML(t('ui.text.0Shown'))}</span><label class="table-toggle"><input class="table-checkbox" type="checkbox"> ${escapeHTML(t('ui.text.table2'))}</label><label class="table-toggle"><input class="tree-checkbox" type="checkbox"> ${escapeHTML(t('ui.text.tree'))}</label><button class="hierarchy-button" type="button" aria-haspopup="dialog" hidden>${escapeHTML(t('ui.text.hierarchy'))}</button></div>
                        <div class="list-toolbar-right">
                            <task-sort-controls class="main-sort" aria-label="${escapeHTML(t('ui.text.sortMainTaskList'))}"></task-sort-controls>
                            <searcher-element on-now-filter class="task-search" aria-label="${escapeHTML(t('ui.text.searchTasks'))}"></searcher-element>
                        </div>
                    </div>
                    <div class="active-filter" hidden><span></span><button type="button">${escapeHTML(t('ui.text.clearGrouping'))}</button></div>
                    <section class="task-list" aria-live="polite"></section>
                    </section>
                    ${['plans', 'goals', 'wants'].map(kind => `
                        <section id="${kind}-view" role="tabpanel" aria-labelledby="${kind}-tab" hidden>
                            <button class="capture-open" type="button" data-capture-open="${kind}" aria-controls="${kind}-capture" hidden>${escapeHTML(t('ui.text.newValue', { value7: uiLabel(kind.slice(0, -1), true) }))}</button>
                            <div class="capture-region" id="${kind}-capture">
                            <div class="welcome-row"><div><div class="eyebrow">${kind === 'goals' ? t('ui.text.goalsEyebrow') : kind === 'plans' ? t('ui.text.fromThinkingToDoing') : t('ui.text.roomForPossibilities')}</div><h1>${kind === 'goals' ? t('ui.text.goalsHeading') : kind === 'plans' ? t('ui.text.shapeAPlan') : t('ui.text.whatWouldYouLikeToHaveOrAchieve')}</h1></div></div>
                            <p class="planning-help">${kind === 'goals' ? t('ui.text.goalsHelp') : kind === 'plans' ? t('ui.text.developYourApproachAndLinkTheTasksThatMakeItHappenAssociationsOnThoseTasksRollUpIntoT') : t('ui.text.captureVagueDesiresAndAspirationsThenTurnThemIntoPlansWhenTheyTakeShape')}</p>
                            <section class="capture-card"><form class="planning-capture capture-form" data-kind="${kind}"><input class="capture-input" maxlength="1000" aria-label="${escapeHTML(t('ui.text.newValue6Title', { value6: uiLabel(kind.slice(0, -1)) }))}" placeholder="${kind === 'goals' ? t('ui.text.goalPlaceholder') : kind === 'plans' ? t('ui.text.giveYourPlanAName') : t('ui.text.captureADesireOrAspiration')}" required><button class="add-button" type="submit">${escapeHTML(t('ui.text.addValue8', { value8: uiLabel(kind.slice(0, -1)) }))}</button></form></section>
                            </div>
                            <div class="planning-search"><input type="search" data-planning-search="${kind}" aria-label="${escapeHTML(t('ui.text.searchValue10', { value10: uiLabel(kind) }))}" placeholder="${escapeHTML(t('ui.text.searchValue11ThinkingAndAssociations', { value11: uiLabel(kind) }))}"></div>
                            <div class="active-filter planning-filter" data-kind="${kind}" hidden><span></span><button type="button" data-clear-planning-filter>${escapeHTML(t('ui.text.clearGrouping'))}</button></div>
                            <section class="planning-list" data-kind="${kind}" aria-live="polite"></section>
                        </section>
                    `).join('')}
                </main>
                <aside class="insights-column" id="insights-drawer" aria-label="${escapeHTML(t('ui.text.workAnalytics'))}">
                    <div class="insights-sticky">
                    <section class="stats-row" aria-label="${escapeHTML(t('ui.text.taskSummary'))}">
                        <div class="stat"><span class="eyebrow">${escapeHTML(t('ui.text.humanTime'))}</span><span class="stat-value" data-stat="human-today">${escapeHTML(t('ui.text.0s'))}</span></div>
                        <div class="stat"><span class="eyebrow">${escapeHTML(t('ui.text.agentTime'))}</span><span class="stat-value" data-stat="agent-today">${escapeHTML(t('ui.text.0s'))}</span></div>
                        <div class="stat"><span class="eyebrow">${escapeHTML(t('ui.text.openTasks'))}</span><span class="stat-value" data-stat="open">0</span></div>
                    </section>
                        <div class="insights-heading">
                            <h2>${escapeHTML(t('ui.text.workComposition'))}</h2>
                            <div class="insights-heading-right">
                                <span class="live-label">${escapeHTML(t('ui.text.live'))}</span>
                                <button type="button" class="drawer-close" id="insights-close" aria-label="${escapeHTML(t('ui.text.closeWorkComposition'))}">✕</button>
                            </div>
                        </div>
                        <task-visualization></task-visualization>
                        <div class="portable-card"><strong>${escapeHTML(t('ui.text.thePageIsTheApp'))}</strong><p>${escapeHTML(t('ui.text.downloadAWorkingHTMLCopyWithYourWantsPlansAndTasksEmbeddedEditsStayPrivateInThisBrows'))}</p></div>
                    </div>
                </aside>
            </div>
            <aside class="today-drawer" id="today-drawer" tabindex="-1" aria-labelledby="today-heading" aria-hidden="true" inert>
                <div class="drawer-header">
                    <div class="list-heading"><h2 id="today-heading">${escapeHTML(t('ui.text.today'))}</h2><span class="today-count list-count">${escapeHTML(t('ui.text.0Tasks'))}</span></div>
                    <button type="button" class="drawer-close" id="today-close" aria-label="${escapeHTML(t('ui.text.closeToday'))}">✕</button>
                </div>
                <today-time></today-time>
                <lock-in-controls></lock-in-controls>
                <p class="today-lock" id="today-lock" role="status" hidden>${escapeHTML(t('ui.text.lockIn2'))}</p>
                <form class="today-capture">
                    <input class="capture-input" maxlength="1000" autocomplete="off" placeholder="${escapeHTML(t('ui.text.addATaskAndPressEnter'))}" aria-label="${escapeHTML(t('ui.text.newTaskText'))}" required>
                    <button class="add-button" type="submit">${escapeHTML(t('ui.text.addTask'))}</button>
                </form>
                <p class="today-capture-status" role="status"></p>
                <task-sort-controls class="today-sort" aria-label="${escapeHTML(t('ui.text.sortTodayTasks'))}"></task-sort-controls>
                <section class="today-task-list" aria-label="${escapeHTML(t('ui.text.todayTasks'))}" aria-live="polite"></section>
            </aside>
            <button type="button" class="panel-grab-tab today-tab" id="today-tab" aria-label="${escapeHTML(t('ui.text.toggleTodayPanel'))}" aria-controls="today-drawer" aria-describedby="today-lock" aria-expanded="false" title="${escapeHTML(t('ui.text.todayDragUpOrDownToMoveArrowKeysAlsoMoveTheTab'))}">
                <span class="tab-text">${escapeHTML(t('ui.text.today'))}</span>
            </button>
            <button type="button" class="panel-grab-tab left-tab" id="associations-tab" aria-label="${escapeHTML(t('ui.text.toggleAssociationsPanel'))}" aria-expanded="false" title="${escapeHTML(t('ui.text.associations'))}">
                <span class="tab-text">${escapeHTML(t('ui.text.associations'))}</span>
            </button>
            <button type="button" class="panel-grab-tab right-tab" id="insights-tab" aria-label="${escapeHTML(t('ui.text.toggleAnalyticsPanel'))}" aria-expanded="false" title="${escapeHTML(t('ui.text.analytics'))}">
                <span class="tab-text">${escapeHTML(t('ui.text.analytics'))}</span>
            </button>
            <button type="button" class="lock-in-pill" id="lock-in-pill" aria-pressed="false">${escapeHTML(t('ui.text.lockIn3'))} <span class="lock-in-emoji">🔓</span></button>
            <div class="drawer-scrim" id="drawer-scrim" aria-hidden="true"></div>
            <div class="protect-modal" id="protect-modal" role="dialog" aria-modal="true" aria-labelledby="protect-modal-task" aria-hidden="true" inert tabindex="-1">
                <div class="protect-modal-content">
                    <form class="protect-new-task">
                        <label for="protect-new-task-text">${escapeHTML(t('ui.text.newTask'))}</label>
                        <div class="protect-new-task-row">
                            <input id="protect-new-task-text" name="text" maxlength="1000" placeholder="${escapeHTML(t('ui.text.captureANewTask'))}" required>
                            <button type="submit" class="protect-btn protect-btn-secondary">${escapeHTML(t('ui.text.addTask2'))}</button>
                        </div>
                        <p class="protect-form-status" role="status"></p>
                    </form>
                    <h2 class="protect-modal-task" id="protect-modal-task"></h2>
                    <div class="protect-donut-wrapper">
                        <svg class="protect-donut-svg" viewBox="0 0 320 320" width="320" height="320" aria-hidden="true">
                            <circle class="protect-donut-bg" cx="160" cy="160" r="130" fill="none" stroke="rgba(255, 253, 247, 0.12)" stroke-width="14" />
                            <circle class="protect-donut-arc" cx="160" cy="160" r="130" fill="none" stroke="var(--accent, #D00E00)" stroke-width="14" stroke-linecap="round" stroke-dasharray="816.814" stroke-dashoffset="816.814" transform="rotate(-90 160 160)" />
                        </svg>
                        <div class="protect-modal-center">
                            <div class="protect-modal-time">22:00</div>
                            <div class="protect-modal-plan-label">${escapeHTML(t('ui.text.sprint22min'))}</div>
                        </div>
                    </div>
                    <div class="protect-modal-actions">
                        <button type="button" class="protect-btn protect-btn-pause">${escapeHTML(t('ui.text.pause'))}</button>
                        <button type="button" class="protect-btn protect-btn-stop">${escapeHTML(t('ui.text.stop'))}</button>
                    </div>
                    <form class="protect-notes-form">
                        <label for="protect-task-notes">${escapeHTML(t('ui.text.taskNotesChangesAreEphemeralPressSaveToKeepThem'))}</label>
                        <textarea id="protect-task-notes" maxlength="10000"></textarea>
                        <button type="submit" class="protect-btn protect-btn-secondary">${escapeHTML(t('ui.text.save'))}</button>
                        <p class="protect-form-status" role="status"></p>
                    </form>
                </div>
            </div>
            <div class="toast-region" role="status" aria-live="polite"></div>
            <task-hierarchy-editor></task-hierarchy-editor>
            <dialog class="calendar-task-dialog" id="calendar-task-dialog" aria-label="Edit task">
                <div class="calendar-task-dialog-header"><strong>Edit task</strong><button type="button" data-close-calendar-task aria-label="Done editing task" title="Done">✓</button></div>
                <div class="calendar-task-editor"></div>
            </dialog>
            <dialog class="agent-manager" id="agent-manager" aria-labelledby="agent-manager-title">
                <h2 id="agent-manager-title">${escapeHTML(t('ui.text.namedAgents'))}</h2>
                <p>${escapeHTML(t('ui.text.agentNamesAreSharedAcrossAllTasksAnAgentCanBeDeletedWhenNoTasksAreAssignedToIt'))}</p>
                <form class="global-agent-form"><input class="global-agent-name" maxlength="120" aria-label="${escapeHTML(t('ui.text.agentName'))}" placeholder="${escapeHTML(t('ui.text.addANamedAgent'))}" required><button type="submit">${escapeHTML(t('ui.text.add'))}</button></form>
                <p class="agent-error" role="status"></p>
                <div class="agent-list"></div>
                <button type="button" id="agent-manager-close">${escapeHTML(t('ui.text.close'))}</button>
            </dialog>
            <dialog class="language-first-run-dialog" id="language-first-run-dialog" aria-labelledby="language-first-run-title">
                <h2 id="language-first-run-title">${escapeHTML(t('ui.text.chooseYourLanguage'))}</h2>
                <div class="first-run-lang-list"></div>
                <div class="first-run-actions">
                    <button type="button" class="first-run-confirm primary" id="first-run-confirm-btn">${escapeHTML(t('ui.text.save'))}</button>
                </div>
            </dialog>
        `;
    }

    openCalendarTask(id) {
        const task = this.tasks.find(task => task.id === id);
        if (!task) return;
        const dialog = this.querySelector('#calendar-task-dialog');
        const item = this.createTaskItem(task);
        item.calendarMode = true;
        item.setExpanded(true);
        item.compactTab = 'task';
        dialog.querySelector('.calendar-task-editor').replaceChildren(item);
        this.calendarTaskId = id;
        if (!dialog.open) dialog.showModal();
        item.shadowRoot.querySelector('.text')?.focus({ preventScroll: true });
    }

    syncCalendarTaskDialog() {
        const dialog = this.querySelector('#calendar-task-dialog');
        if (!dialog?.open) return;
        const task = this.tasks.find(task => task.id === this.calendarTaskId);
        if (!task) { dialog.close(); return; }
        const item = dialog.querySelector('task-item');
        if (item) {
            item.agentCatalog = this.agents;
            item.planCatalog = this.plans;
            item.associationCatalog = this.associationCatalogFor(task.id);
            item.priorityLimit = this.priorityLimitFor(task.id);
            item.task = task;
            item.setExpanded(true);
        }
    }

    bindAgentEvents() {
        this.addEventListener('task-compact-tab-change', event => {
            const { id, tab } = event.detail;
            this.taskCompactTabs.set(id, tab);
            this.querySelectorAll('task-item').forEach(item => { if (item.dataset.taskId === id) item.compactTab = tab; });
        });
        this.addEventListener('task-editor-tab-change', event => {
            const { id, tab } = event.detail;
            this.taskEditorTabs.set(id, tab);
            this.querySelectorAll('task-item').forEach(item => { if (item.dataset.taskId === id) item.editorTab = tab; });
        });
        this.addEventListener('task-estimate-change', event => this.tools.call('updateTask', { id: event.detail.id, patch: { estimatedMinutes: event.detail.estimatedMinutes } }, { quiet: true, source: event.target }));
        this.addEventListener('task-agent-config-change', event => this.tools.call('updateTask', { id: event.detail.id, patch: event.detail.patch }, { quiet: true, source: event.target }).catch(error => this.toast(error.message)));
        this.addEventListener('task-agent-run', event => window.taskimatic.tools.call('createSubagent', { taskId: event.detail.id }).catch(error => this.toast(error.message)));
        this.addEventListener('task-agent-cancel', event => window.taskimatic.tools.call('cancelSubagent', { taskId: event.detail.id }).catch(error => this.toast(error.message)));
        this.addEventListener('task-prompts-change', event => this.tools.call('updateTask', { id: event.detail.id, patch: { prompts: event.detail.prompts } }, { quiet: true, source: event.target }));
        this.addEventListener('task-agent-change', event => this.tools.call('updateTask', { id: event.detail.id, patch: { agentId: event.detail.agentId } }));
        this.addEventListener('task-agent-create', async event => {
            try {
                const agent = await this.createAgent({ name: event.detail.name });
                await this.tools.call('updateTask', { id: event.detail.id, patch: { agentId: agent.id } });
            } catch (error) { this.toast(error.message); }
        });
        this.addEventListener('task-agents-manage', () => {
            this.renderAgents();
            this.querySelector('#agent-manager').showModal();
        });
        this.querySelector('#agent-manager-close').addEventListener('click', () => this.querySelector('#agent-manager').close());
        this.querySelector('.global-agent-form').addEventListener('submit', async event => {
            event.preventDefault();
            const input = this.querySelector('.global-agent-name');
            try {
                await this.createAgent({ name: input.value });
                input.value = '';
                input.focus();
            } catch (error) { this.querySelector('.agent-error').textContent = error.message; }
        });
    }

    renderAgents() {
        const list = this.querySelector('.agent-list');
        list.replaceChildren();
        this.querySelector('.agent-error').textContent = '';
        for (const agent of [...this.agents].sort((a, b) => a.name.localeCompare(b.name))) {
            const count = agentTaskReferences(this.tasks, agent.id).length;
            const row = document.createElement('div');
            row.className = 'agent-row';
            row.dataset.agentId = agent.id;
            const name = document.createElement('strong');
            name.textContent = agent.name;
            const usage = document.createElement('span');
            usage.textContent = `${count} ${uiLabel(count === 1 ? 'task' : 'tasks')}`;
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.textContent = t('ui.text.delete');
            remove.disabled = count > 0;
            remove.title = count > 0 ? t('ui.text.unassignThisAgentFromItsTasksBeforeDeletingIt') : t('ui.text.deleteValue0', { value0: agent.name });
            remove.setAttribute('aria-label', t('ui.text.deleteValue0', { value0: agent.name }));
            remove.addEventListener('click', async () => {
                try { await this.deleteAgent(agent.id); }
                catch (error) { this.querySelector('.agent-error').textContent = error.message; }
            });
            row.append(name, usage, remove);
            list.append(row);
        }
        if (!this.agents.length) {
            const empty = document.createElement('p');
            empty.textContent = t('ui.text.addAnAgentNameHereOrFromATaskSDropdown');
            list.append(empty);
        }
    }

    // UI, compatibility API and tool registries all enter the same mutation queue.
    // A rejected operation releases the queue so a corrected request can proceed.
    enqueueMutation(operation) {
        const result = (this.mutationTail || Promise.resolve()).then(async () => {
            await this.ready;
            return operation();
        });
        this.mutationTail = result.catch(() => {});
        return result;
    }

    whenIdle() { return this.mutationTail || Promise.resolve(); }

    renderTaskWorkArea(...args) { return this.enqueueMutation(() => this._renderTaskWorkArea(...args)); }
    appendTaskMessage(...args) { return this.enqueueMutation(() => this._appendTaskMessage(...args)); }

    async _renderTaskWorkArea(id, input) {
        if (typeof input.html !== 'string' || input.html.length > 1000000) throw new Error('Work Area HTML must be a string of at most 1,000,000 characters.');
        const task = await this._updateTask(id, { agentWorkArea: { title: input.title || 'Work Area', html: input.html, updatedAt: nowISO() } }, { contentOnly: true });
        return cloneValue(task.agentWorkArea);
    }

    async _appendTaskMessage(id, input) {
        const task = this.tasks.find(task => task.id === id);
        if (!task) throw new Error('Task not found.');
        if (typeof input.text !== 'string' || !input.text.trim() || input.text.length > 50000) throw new Error('Messages must contain 1–50,000 characters.');
        const message = { id: uid('message'), sender: input.sender || 'manager', text: input.text, runId: input.runId || null, createdAt: nowISO() };
        const updated = await this._updateTask(id, { agentMessages: [...(task.agentMessages || []), message] }, { contentOnly: true });
        return cloneValue(updated.agentMessages.at(-1));
    }

    createAgent(...args) { return this.enqueueMutation(() => this._createAgent(...args)); }
    deleteAgent(...args) { return this.enqueueMutation(() => this._deleteAgent(...args)); }
    addEntityAssociation(...args) { return this.enqueueMutation(() => this._addEntityAssociation(...args)); }
    removeEntityAssociation(...args) { return this.enqueueMutation(() => this._removeEntityAssociation(...args)); }
    createPlanningChild(...args) { return this.enqueueMutation(() => this._createPlanningChild(...args)); }
    createPlanning(...args) { return this.enqueueMutation(() => this._createPlanning(...args)); }
    updatePlanning(...args) { return this.enqueueMutation(() => this._updatePlanning(...args)); }
    deletePlanning(...args) { return this.enqueueMutation(() => this._deletePlanning(...args)); }
    createTask(...args) { return this.enqueueMutation(() => this._createTask(...args)); }
    reprioritize(...args) { return this.enqueueMutation(() => this._reprioritize(...args)); }
    setTaskPriority(...args) { return this.enqueueMutation(() => this._setTaskPriority(...args)); }
    updateTask(...args) { return this.enqueueMutation(() => this._updateTask(...args)); }
    deleteTask(...args) { return this.enqueueMutation(() => this._deleteTask(...args)); }
    startTimer(...args) { return this.enqueueMutation(() => this._startTimer(...args)); }
    stopTimer(...args) { return this.enqueueMutation(() => this._stopTimer(...args)); }
    updateSession(...args) { return this.enqueueMutation(() => this._updateSession(...args)); }
    deleteSession(...args) { return this.enqueueMutation(() => this._deleteSession(...args)); }
    addAssociation(...args) { return this.enqueueMutation(() => this._addAssociation(...args)); }
    removeAssociation(...args) { return this.enqueueMutation(() => this._removeAssociation(...args)); }
    importData(...args) { return this.enqueueMutation(() => this._importData(...args)); }

    async _createAgent(input) {
        const record = normalizeAgent(typeof input === 'string' ? { name: input } : input);
        if (!record.name) throw new Error(t('error.messages.anAgentNameIsRequired'));
        if (this.agents.some(agent => agent.id === record.id)) throw new Error(t('error.messages.agentAlreadyExistsValue0', { value0: record.id }));
        const existing = this.agents.find(agent => agent.name.toLowerCase() === record.name.toLowerCase());
        if (existing) return cloneValue(existing);
        await this.repository.put(record, 'agents');
        this.agents.push(record);
        this.renderAll();
        this.emitChange('agent-created', record);
        return cloneValue(record);
    }

    async _deleteAgent(id) {
        const agent = this.agents.find(agent => agent.id === id);
        if (!agent) throw new Error(t('error.messages.agentNotFoundValue0', { value0: id }));
        const references = agentTaskReferences(this.tasks, id);
        if (references.length) throw new Error(t('error.messages.cannotDeleteValue0Value1Value2StillAssigned', { value0: agent.name, value1: references.length, value2: t(references.length === 1 ? 'ui.text.assignedTaskIs' : 'ui.text.assignedTasksAre') }));
        await this.repository.delete(id, 'agents');
        this.agents = this.agents.filter(agent => agent.id !== id);
        this.renderAll();
        this.emitChange('agent-deleted', agent);
        return { id, deleted: true };
    }

    sizeWorkspace() {
        // Fixed bottom controls sit outside the layout; reserve their actual height.
        let inset = 0;
        for (const rail of [this.querySelector('.nav-list'), document.querySelector('.workspace-tab-list')]) {
            if (!rail || getComputedStyle(rail).position !== 'fixed') continue;
            const bounds = rail.getBoundingClientRect();
            if (bounds.height) inset = Math.max(inset, window.innerHeight - bounds.top);
        }
        this.style.setProperty('--workspace-bottom-inset', `${Math.max(0, inset)}px`);
    }

    setMainView(kind, focus = false) {
        const views = ['times', 'tasks', 'plans', 'goals', 'wants'];
        if (!views.includes(kind)) return;
        this.mainView = kind;
        for (const view of views) {
            const active = view === kind;
            const tab = this.querySelector(`#${view}-tab`);
            tab.setAttribute('aria-selected', String(active));
            tab.tabIndex = active ? 0 : -1;
            this.querySelector(`#${view}-view`).hidden = !active;
            if (active && focus) tab.focus();
        }
        this.renderAssociations();
        this.renderPlanning();
        if (kind === 'times') {
            this.sizeWorkspace();
            requestAnimationFrame(() => this.querySelector('#times-connector')?.scrollToNow());
        }
    }

    collapseCaptureCards() {
        this.querySelectorAll('.capture-region').forEach(region => {
            const button = this.querySelector(`[aria-controls="${region.id}"]`);
            if (region.hidden || region.dataset.collapsing) return;
            region._captureAnimation?.cancel();
            const finish = () => {
                region.hidden = true;
                button.hidden = false;
                delete region.dataset.collapsing;
            };
            if (region.closest('[role="tabpanel"]').hidden || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
                finish();
                return;
            }
            region.dataset.collapsing = 'true';
            region._captureAnimation = region.animate(
                [{ height: `${region.offsetHeight}px`, opacity: 1, overflow: 'hidden' }, { height: '0px', opacity: 0, overflow: 'hidden' }],
                { duration: 500, easing: 'ease-in-out' }
            );
            region._captureAnimation.onfinish = finish;
        });
    }

    bindPlanningEvents() {
        this.querySelectorAll('.capture-open').forEach(button => button.addEventListener('click', () => {
            const card = this.querySelector(`#${button.dataset.captureOpen}-capture`);
            card.hidden = false;
            button.hidden = true;
            if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
                card._captureAnimation = card.animate(
                    [{ height: '0px', opacity: 0, overflow: 'hidden' }, { height: `${card.offsetHeight}px`, opacity: 1, overflow: 'hidden' }],
                    { duration: 250, easing: 'ease-in-out' }
                );
            }
            card.querySelector('input').focus({ preventScroll: true });
        }));
        const collapseOutsideCapture = event => {
            if (!event.composedPath().some(node => node.classList?.contains('capture-region') || node.classList?.contains('capture-open'))) this.collapseCaptureCards();
        };
        this.addEventListener('pointerdown', collapseOutsideCapture, true);
        this.addEventListener('focusin', collapseOutsideCapture, true);
        window.addEventListener('scroll', this.handleCaptureScroll, true);
        const kinds = ['times', 'tasks', 'plans', 'goals', 'wants'];
        this.querySelectorAll('.workspace-tab').forEach(tab => {
            tab.addEventListener('click', () => this.setMainView(tab.dataset.view));
            tab.addEventListener('keydown', event => {
                if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                event.preventDefault();
                const index = kinds.indexOf(tab.dataset.view);
                const next = event.key === 'Home' ? 0 : event.key === 'End' ? kinds.length - 1
                    : (index + (event.key === 'ArrowRight' ? 1 : -1) + kinds.length) % kinds.length;
                this.setMainView(kinds[next], true);
            });
        });
        this.querySelectorAll('.planning-capture').forEach(form => form.addEventListener('submit', async event => {
            event.preventDefault();
            const input = form.querySelector('input');
            const parsed = parseQuickTask(input.value);
            if (!parsed.text) return;
            const captured = input.value;
            input.value = '';
            this.planningSearch[form.dataset.kind] = '';
            this.querySelector(`[data-planning-search="${form.dataset.kind}"]`).value = '';
            this.associationFilter = null;
            this.updateLocationHash(null);
            const record = await this.runPlanningAction(() => this.createPlanning(form.dataset.kind, parsed));
            if (!record && !input.value) input.value = captured;
            input.focus();
        }));
        this.querySelectorAll('[data-planning-search]').forEach(input => input.addEventListener('input', () => {
            this.planningSearch[input.dataset.planningSearch] = input.value.toLowerCase();
            this.renderPlanning();
        }));
        this.querySelectorAll('[data-clear-planning-filter]').forEach(button => button.addEventListener('click', () => this.setAssociationFilter(null)));
        this.addEventListener('task-plan-change', event => this.tools.call('updateTask', { id: event.detail.id, patch: { planId: event.detail.planId } }));
        this.addEventListener('planning-tab-change', event => this.planningTabs.set(`${event.detail.kind}:${event.detail.id}`, event.detail.tab));
        this.addEventListener('planning-update', event => this.runPlanningAction(() => this.tools.call(`update${event.detail.kind.slice(0, -1).replace(/^./, c => c.toUpperCase())}`, { id: event.detail.id, patch: event.detail.patch }, { quiet: event.detail.quiet, source: event.target })));
        this.addEventListener('planning-delete', event => this.runPlanningAction(() => this.tools.call(`delete${event.detail.kind.slice(0, -1).replace(/^./, c => c.toUpperCase())}`, { id: event.detail.id })));
        this.addEventListener('planning-association-add', event => this.runPlanningAction(() => this.tools.call(`add${event.detail.kind.slice(0, -1).replace(/^./, c => c.toUpperCase())}Association`, { id: event.detail.id, association: event.detail.association })));
        this.addEventListener('planning-association-remove', event => this.runPlanningAction(() => this.tools.call(`remove${event.detail.kind.slice(0, -1).replace(/^./, c => c.toUpperCase())}Association`, { id: event.detail.id, association: event.detail.association })));
        this.addEventListener('planning-child-add', event => this.runPlanningAction(() => this.tools.call('createChild', { kind: event.detail.kind, id: event.detail.id, input: event.detail.input })));
        this.addEventListener('planning-navigate', event => {
            const { targetKind, targetId } = event.detail;
            if (targetKind === 'tasks') { this.closeDrawers(); this.revealTask(targetId); return; }
            this.associationFilter = null;
            this.updateLocationHash(null);
            this.planningSearch[targetKind] = '';
            this.querySelector(`[data-planning-search="${targetKind}"]`).value = '';
            this.closeDrawers();
            this.setMainView(targetKind);
            this.renderAll();
            const item = [...this.querySelectorAll(`.planning-list[data-kind="${targetKind}"] ${targetKind.slice(0, -1)}-item`)].find(item => item.dataset.recordId === targetId);
            item?.setAttribute('attention', '');
            item?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            item?.shadowRoot.querySelector('.text').focus({ preventScroll: true });
            if (item) setTimeout(() => item.removeAttribute('attention'), 1700);
        });
    }

    subscribePlanningModel() {
        if (this._unsubscribePlanning) return;
        this._unsubscribePlanning = this.liveModel.subscribe(change => {
            this.renderPlanningViews();
            this.renderCounts();
            this.renderPlansNav();
            this.renderAssociations();
            document.dispatchEvent(new CustomEvent('taskimatic:model-change', { detail: change }));
        });
    }

    renderPlanning(source = null, action = 'reconciled') {
        this.subscribePlanningModel();
        if (!this.liveModel.replace(this, { source, action })) this.renderPlanningViews();
    }

    renderPlanningViews() {
        for (const kind of ['plans', 'goals', 'wants']) {
            const list = this.querySelector(`.planning-list[data-kind="${kind}"]`);
            const records = this.listPlanning(kind, { search: this.planningSearch[kind], association: this.associationFilter });
            const filter = this.querySelector(`.planning-filter[data-kind="${kind}"]`);
            filter.hidden = !this.associationFilter;
            if (this.associationFilter) filter.querySelector('span').textContent = `${this.associationFilter.type}: ${this.associationFilter.type === 'file' ? fileAssociationName(this.associationFilter) : this.associationFilter.value}`;
            const existing = new Map([...list.children].filter(item => item.dataset.recordId).map(item => [item.dataset.recordId, item]));
            const items = records.map(record => {
                const current = existing.get(record.id);
                if (current) return current;
                const element = document.createElement(`${kind.slice(0, -1)}-item`);
                element.setData({ ...this.liveModel.planningData(kind, record.id), selectedTab: this.planningTabs.get(`${kind}:${record.id}`) });
                element.model = this.liveModel;
                return element;
            });
            // Keep existing editors connected; moving or rebuilding all cards
            // cancels pending saves and loses input focus and subscriptions.
            const keep = new Set(items);
            [...list.children].filter(item => !keep.has(item)).forEach(item => item.remove());
            items.forEach((item, index) => {
                const current = list.children[index] || null;
                if (current !== item) list.insertBefore(item, current);
            });
            if (!records.length) {
                const empty = document.createElement('div');
                empty.className = 'empty-state';
                const title = document.createElement('h3');
                title.textContent = this[kind].length ? t('ui.text.noMatches') : kind === 'goals' ? t('ui.text.goalsEmptyTitle') : kind === 'plans' ? t('ui.text.makeSpaceForAPlan') : t('ui.text.letAnIdeaTakeShape');
                const copy = document.createElement('p');
                copy.textContent = this[kind].length ? t('ui.text.tryAnotherSearchOrAssociation') : kind === 'goals' ? t('ui.text.goalsEmptyHelp') : kind === 'plans' ? t('ui.text.nameYourPlanAboveExploreItInMyThinkingAndTurnNextStepsIntoLinkedTasks') : t('ui.text.captureAnAspirationAboveItCanGrowIntoPlansWhenYouAreReady');
                empty.append(title, copy);
                list.append(empty);
            }
        }
    }

    async runPlanningAction(operation) {
        try { return await operation(); }
        catch (error) {
            this.toast(error.message);
            this.dispatchEvent(new CustomEvent('planning-error', { bubbles: true, composed: true, detail: { message: error.message } }));
            return null;
        }
    }

    listPlanning(kind, query = {}) {
        if (!['plans', 'goals', 'wants'].includes(kind)) throw new Error(t('error.messages.expectedPlansOrWants'));
        const search = String(query.search || '').toLowerCase();
        const [association] = normalizeAssociations(query.association ? [query.association] : []);
        return cloneValue(this[kind].map(record => ({ ...record, effectiveAssociations: planningAssociations(kind, record, this) }))
            .filter(record => (query.wantId === undefined || record.wantId === query.wantId)
                && (query.goalId === undefined || record.goalId === query.goalId)
                && (!search || `${record.text} ${record.successCriteria || ''} ${record.targetDate || ''} ${record.notes || ''} ${record.myThinking || ''} ${record.aiThinking || ''} ${JSON.stringify(record.effectiveAssociations)}`.toLowerCase().includes(search))
                && (!association || record.effectiveAssociations.some(item => item.type === association.type && item.value.toLowerCase() === association.value.toLowerCase())))
            .sort((a, b) => a.text.localeCompare(b.text, undefined, { sensitivity: 'base', numeric: true })));
    }

    async _addEntityAssociation(kind, id, association) {
        if (kind === 'tasks') return this._addAssociation(id, association);
        if (!['plans', 'goals', 'wants'].includes(kind)) throw new Error('Unknown entity kind');
        await this.pendingPlanningCreates.get(id);
        const record = this[kind].find(item => item.id === id);
        if (!record) throw new Error(`Record not found: ${id}`);
        return this._updatePlanning(kind, id, { associations: normalizeAssociations([...record.associations, association]) });
    }

    async _removeEntityAssociation(kind, id, association) {
        if (kind === 'tasks') return this._removeAssociation(id, association);
        if (!['plans', 'goals', 'wants'].includes(kind)) throw new Error('Unknown entity kind');
        await this.pendingPlanningCreates.get(id);
        const record = this[kind].find(item => item.id === id);
        if (!record) throw new Error(`Record not found: ${id}`);
        const [target] = normalizeAssociations([association]);
        return this._updatePlanning(kind, id, { associations: record.associations.filter(item => !(item.type === target?.type && item.value.toLowerCase() === target.value.toLowerCase())) });
    }

    async _createPlanningChild(kind, id, input) {
        if (!['plans', 'goals', 'wants'].includes(kind)) throw new Error('Unknown parent kind');
        await this.pendingPlanningCreates.get(id);
        if (!this[kind].some(item => item.id === id)) throw new Error(`Parent not found: ${id}`);
        if (kind === 'plans') return this._createTask({ ...input, planId: id });
        if (kind === 'goals') return this._createPlanning('plans', { ...input, goalId: id });
        return this._createPlanning('goals', { ...input, wantId: id });
    }

    async _createPlanning(kind, input) {
        if (!['plans', 'goals', 'wants'].includes(kind)) throw new Error(t('error.messages.expectedPlansOrWants'));
        const payload = typeof input === 'string' ? { text: input } : input;
        if (!payload || !cleanString(payload.text ?? payload.title ?? payload.name, 1000)) throw new Error(t('error.messages.aTitleIsRequired'));
        const record = normalizePlanningRecord(kind, payload);
        if (this[kind].some(item => item.id === record.id)) throw new Error(t('error.messages.recordAlreadyExistsValue0', { value0: record.id }));
        if (record.wantId && !this.wants.some(want => want.id === record.wantId)) throw new Error(t('error.messages.wantNotFoundValue0', { value0: record.wantId }));
        if (record.goalId && !this.goals.some(goal => goal.id === record.goalId)) throw new Error(t('error.messages.goalNotFound', { id: record.goalId }));
        this[kind].push(record);
        // Publish before waiting for disk: a slow OPFS write must not hide a new card.
        this.renderPlanning(null, `${kind.slice(0, -1)}-creating`);
        const saved = this.repository.put(record, kind);
        this.pendingPlanningCreates.set(record.id, saved);
        try {
            await saved;
        } catch (error) {
            this[kind] = this[kind].filter(item => item.id !== record.id);
            this.renderPlanning(null, `${kind.slice(0, -1)}-create-failed`);
            throw error;
        } finally {
            this.pendingPlanningCreates.delete(record.id);
        }
        this.renderAll();
        this.emitChange(`${kind.slice(0, -1)}-created`, record);
        return cloneValue(record);
    }

    async _updatePlanning(kind, id, patch = {}, options = {}) {
        await this.pendingPlanningCreates.get(id);
        if (!['plans', 'goals', 'wants'].includes(kind)) throw new Error(t('error.messages.expectedPlansOrWants'));
        const index = this[kind].findIndex(record => record.id === id);
        if (index < 0) throw new Error(t('error.messages.recordNotFoundValue0', { value0: id }));
        if ('text' in patch && !cleanString(patch.text, 1000)) throw new Error(t('error.messages.aTitleIsRequired'));
        if (kind === 'plans' && 'notes' in patch && !('myThinking' in patch)) patch = { ...patch, myThinking: patch.notes };
        const record = normalizePlanningRecord(kind, { ...this[kind][index], ...patch, id, createdAt: this[kind][index].createdAt, updatedAt: nowISO() });
        if (record.wantId && !this.wants.some(want => want.id === record.wantId)) throw new Error(t('error.messages.wantNotFoundValue0', { value0: record.wantId }));
        if (record.goalId && !this.goals.some(goal => goal.id === record.goalId)) throw new Error(t('error.messages.goalNotFound', { id: record.goalId }));
        await this.repository.put(record, kind);
        this[kind].splice(index, 1, record);
        if (options.quiet) {
            this.renderPlanning(options.source);
            this.renderAssociations();
            this.querySelectorAll('task-item').forEach(item => {
                item.planCatalog = this.plans;
                const select = item.shadowRoot.querySelector('.plan-select');
                select.replaceChildren(new Option(t('error.messages.noPlan'), ''), ...this.plans.map(plan => new Option(plan.text, plan.id)));
                select.value = item.task.planId || '';
            });
        } else this.renderAll();
        this.emitChange(`${kind.slice(0, -1)}-updated`, record);
        return cloneValue(record);
    }

    async _deletePlanning(kind, id) {
        await this.pendingPlanningCreates.get(id);
        if (!['plans', 'goals', 'wants'].includes(kind)) throw new Error(t('error.messages.expectedPlansOrWants'));
        const record = this[kind].find(record => record.id === id);
        if (!record) throw new Error(t('error.messages.recordNotFoundValue0', { value0: id }));
        const snapshot = { tasks: this.tasks, plans: this.plans, wants: this.wants, goals: this.goals, agents: this.agents, [kind]: this[kind].filter(record => record.id !== id) };
        if (kind === 'plans') snapshot.tasks = snapshot.tasks.map(task => task.planId === id ? { ...task, planId: null, updatedAt: nowISO() } : task);
        else if (kind === 'goals') snapshot.plans = snapshot.plans.map(plan => plan.goalId === id ? { ...plan, goalId: null, updatedAt: nowISO() } : plan);
        else {
            for (const childKind of ['plans', 'goals']) snapshot[childKind] = snapshot[childKind].map(item => item.wantId === id ? { ...item, wantId: null, updatedAt: nowISO() } : item);
        }
        await this.repository.replaceWorkspace(snapshot);
        Object.assign(this, snapshot);
        this.renderAll();
        this.emitChange(`${kind.slice(0, -1)}-deleted`, record);
        return { id, deleted: true };
    }

    positionTodayTab(top) {
        const tab = this.querySelector('#today-tab');
        if (!tab) return;
        // Leave room for the mobile tabs along the bottom edge.
        const bottomSpace = window.innerWidth <= 820 ? 128 : 8;
        const maxTop = Math.max(8, window.innerHeight - tab.offsetHeight - bottomSpace);
        this.todayTabTop = Math.max(8, Math.min(maxTop, top));
        tab.style.top = `${this.todayTabTop}px`;
    }

    saveTodayTabPosition() {
        try { localStorage.setItem('taskimatic-today-tab-top', String(this.todayTabTop)); }
        catch (error) { /* Keep the position for this session when storage is unavailable. */ }
    }

    bindTodayTabDrag() {
        const tab = this.querySelector('#today-tab');
        this.positionTodayTab(this.todayTabTop);
        tab.addEventListener('pointerdown', (event) => {
            if (!event.isPrimary || event.button !== 0) return;
            this.suppressTodayTabClick = false;
            this.todayTabDrag = { pointerId: event.pointerId, startY: event.clientY, startTop: this.todayTabTop, moved: false };
            tab.setPointerCapture(event.pointerId);
        });
        tab.addEventListener('pointermove', (event) => {
            const drag = this.todayTabDrag;
            if (!drag || drag.pointerId !== event.pointerId) return;
            const delta = event.clientY - drag.startY;
            if (Math.abs(delta) >= 4) drag.moved = true;
            if (!drag.moved) return;
            tab.classList.add('is-dragging');
            this.positionTodayTab(drag.startTop + delta);
        });
        const finishDrag = (event) => {
            const drag = this.todayTabDrag;
            if (!drag || drag.pointerId !== event.pointerId) return;
            this.suppressTodayTabClick = drag.moved;
            this.todayTabDrag = null;
            tab.classList.remove('is-dragging');
            if (tab.hasPointerCapture(event.pointerId)) tab.releasePointerCapture(event.pointerId);
            if (drag.moved) this.saveTodayTabPosition();
        };
        tab.addEventListener('pointerup', finishDrag);
        tab.addEventListener('pointercancel', finishDrag);
        tab.addEventListener('lostpointercapture', finishDrag);
        tab.addEventListener('keydown', (event) => {
            if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            const step = event.shiftKey ? 60 : 20;
            const top = event.key === 'Home' ? 8 : event.key === 'End' ? window.innerHeight
                : this.todayTabTop + (event.key === 'ArrowUp' ? -step : step);
            this.positionTodayTab(top);
            this.saveTodayTabPosition();
        });
    }

    setLockInEnabled(enabled) {
        this.lockInEnabled = Boolean(enabled);
        try { localStorage.setItem('taskimatic-lock-in-enabled', String(this.lockInEnabled)); } catch (error) { /* Storage is optional. */ }
        this.updateLockInPill();
        this.syncTodayDrawer();
    }

    updateLockInPill() {
        const pills = [this.querySelector('#lock-in-pill')];
        if (this.pipWindow && !this.pipWindow.closed) pills.push(this.pipWindow.document.querySelector('#lock-in-pill'));
        for (const pill of pills.filter(Boolean)) {
            pill.innerHTML = `${escapeHTML(t('ui.text.lockInValue0', { value0: this.lockInEnabled ? '!' : '?' }))} <span class="lock-in-emoji">${this.lockInEnabled ? '🔒' : '🔓'}</span>`;
            pill.classList.toggle('is-locked', this.lockInEnabled);
            pill.setAttribute('aria-pressed', String(this.lockInEnabled));
            pill.title = this.lockInEnabled
                ? t('ui.text.lockInOnHumanTimersOpenTheFocusTimerClickToTurnOffDragToMove')
                : t('ui.text.lockInOffClickToTurnOnDragToMove');
        }
    }

    positionLockInPill(targetWindow = window) {
        const positionKey = targetWindow === window ? 'lockInPillPos' : 'pipLockInPillPos';
        const pill = targetWindow === window ? this.querySelector('#lock-in-pill') : targetWindow.document.querySelector('#lock-in-pill');
        if (!pill) return;
        const slot = targetWindow === window ? this.querySelector('#brand-tag') : null;
        if (slot) {
            slot.style.width = `${pill.offsetWidth}px`;
            slot.style.height = `${pill.offsetHeight}px`;
        }
        if (!this[positionKey] && slot) {
            const bounds = slot.getBoundingClientRect();
            pill.style.left = `${bounds.left}px`;
            pill.style.top = `${bounds.top}px`;
            pill.style.bottom = 'auto';
            return;
        }
        if (!this[positionKey]) {
            pill.style.position = '';
            pill.style.left = '';
            pill.style.top = '';
            pill.style.bottom = '';
            return;
        }
        const maxX = Math.max(8, targetWindow.innerWidth - pill.offsetWidth - 8);
        const maxY = Math.max(8, targetWindow.innerHeight - pill.offsetHeight - 8);
        this[positionKey] = {
            x: Math.max(8, Math.min(maxX, this[positionKey].x)),
            y: Math.max(8, Math.min(maxY, this[positionKey].y))
        };
        pill.style.position = 'fixed';
        pill.style.left = `${this[positionKey].x}px`;
        pill.style.top = `${this[positionKey].y}px`;
        pill.style.bottom = 'auto';
    }

    saveLockInPillPosition(targetWindow = window) {
        // Mini Me keeps its own position for the lifetime of the app.
        if (targetWindow !== window) return;
        if (!this.lockInPillPos) return;
        try { localStorage.setItem('taskimatic-lock-in-pill-pos', JSON.stringify(this.lockInPillPos)); }
        catch (error) { /* Keep the position for this session when storage is unavailable. */ }
    }

    bindLockInPill(targetWindow = window) {
        const positionKey = targetWindow === window ? 'lockInPillPos' : 'pipLockInPillPos';
        const dragKey = targetWindow === window ? 'lockInPillDrag' : 'pipLockInPillDrag';
        const suppressKey = targetWindow === window ? 'suppressLockInPillClick' : 'suppressPipLockInPillClick';
        const pill = targetWindow === window ? this.querySelector('#lock-in-pill') : targetWindow.document.querySelector('#lock-in-pill');
        if (!pill) return;
        this.positionLockInPill(targetWindow);
        this.updateLockInPill();
        pill.addEventListener('pointerdown', (event) => {
            if (!event.isPrimary || event.button !== 0) return;
            this[suppressKey] = false;
            const rect = pill.getBoundingClientRect();
            this[dragKey] = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, startPos: { x: rect.left, y: rect.top }, moved: false };
            pill.setPointerCapture(event.pointerId);
        });
        pill.addEventListener('pointermove', (event) => {
            const drag = this[dragKey];
            if (!drag || drag.pointerId !== event.pointerId) return;
            const deltaX = event.clientX - drag.startX;
            const deltaY = event.clientY - drag.startY;
            if (Math.abs(deltaX) + Math.abs(deltaY) >= 4) drag.moved = true;
            if (!drag.moved) return;
            pill.classList.add('is-dragging');
            this[positionKey] = { x: drag.startPos.x + deltaX, y: drag.startPos.y + deltaY };
            this.positionLockInPill(targetWindow);
        });
        const finishDrag = (event) => {
            const drag = this[dragKey];
            if (!drag || drag.pointerId !== event.pointerId) return;
            this[suppressKey] = drag.moved;
            this[dragKey] = null;
            pill.classList.remove('is-dragging');
            if (pill.hasPointerCapture(event.pointerId)) pill.releasePointerCapture(event.pointerId);
            if (drag.moved) this.saveLockInPillPosition(targetWindow);
        };
        pill.addEventListener('pointerup', finishDrag);
        pill.addEventListener('pointercancel', finishDrag);
        pill.addEventListener('lostpointercapture', finishDrag);
        pill.addEventListener('keydown', (event) => {
            if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
            event.preventDefault();
            const step = event.shiftKey ? 60 : 20;
            const rect = pill.getBoundingClientRect();
            const current = this[positionKey] || { x: rect.left, y: rect.top };
            this[positionKey] = {
                x: current.x + (event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0),
                y: current.y + (event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0)
            };
            this.positionLockInPill(targetWindow);
            this.saveLockInPillPosition(targetWindow);
        });
    }

    isTodayLocked() {
        return Boolean(this.lockInEnabled);
    }

    syncTodayDrawer() {
        const locked = this.isTodayLocked();
        const close = this.querySelector('#today-close');
        if (!close) return;
        close.disabled = locked;
        close.title = locked ? t('ui.text.lockIn2') : t('ui.text.closeToday');
        this.querySelector('#today-lock').hidden = !locked;
        if (locked && this.activeDrawer !== 'today') this.openDrawer('today');
    }

    toggleDrawer(drawerName) {
        if (this.activeDrawer === drawerName) {
            this.closeDrawers();
        } else {
            this.openDrawer(drawerName);
        }
    }

    openDrawer(drawerName) {
        if (this.isTodayLocked() && drawerName !== 'today') return false;
        this.activeDrawer = drawerName;
        for (const name of ['associations', 'insights', 'today']) {
            const drawer = this.querySelector(`#${name}-drawer`);
            const tab = this.querySelector(`#${name}-tab`);
            const open = drawerName === name;
            drawer?.classList.toggle('is-open', open);
            tab?.setAttribute('aria-expanded', String(open));
            tab?.classList.toggle('active', open);
            if (name === 'today' && drawer) {
                drawer.inert = !open;
                drawer.setAttribute('aria-hidden', String(!open));
                if (open) {
                    const close = this.querySelector('#today-close');
                    (close.disabled ? drawer : close).focus({ preventScroll: true });
                }
            }
        }
        this.querySelector('#drawer-scrim')?.classList.toggle('is-active', Boolean(drawerName));
        return true;
    }

    closeDrawers() {
        const previous = this.activeDrawer;
        if (!this.openDrawer(null)) return;
        this.querySelector(`#${previous}-tab`)?.focus({ preventScroll: true });
    }

    positionBrandHelp() {
        const bubble = this.querySelector('#brand-help');
        const mark = this.querySelector('.brand-mark');
        if (!bubble || !mark) return;
        const bounds = mark.getBoundingClientRect();
        const width = Math.min(330, window.innerWidth - 32);
        bubble.style.left = `${Math.max(16, Math.min(bounds.left, window.innerWidth - width - 16))}px`;
        bubble.style.top = `${bounds.bottom + 14}px`;
    }

    initFontScale() {
        let savedScale = 1.0;
        try {
            const raw = localStorage.getItem('taskimatic:font-scale');
            if (raw) {
                const parsed = parseFloat(raw);
                if (Number.isFinite(parsed) && parsed >= 0.5 && parsed <= 3.0) {
                    savedScale = parsed;
                }
            }
        } catch {}
        this.setFontScale(savedScale, { persist: false });
    }

    setFontScale(scale, { persist = true } = {}) {
        const rounded = Math.round(scale * 100) / 100;
        this.fontScale = Math.min(3.0, Math.max(0.5, rounded));
        document.documentElement.style.setProperty('--font-scale', String(this.fontScale));
        if (this.pipWindow && !this.pipWindow.closed) {
            this.pipWindow.document.documentElement.style.setProperty('--font-scale', String(this.fontScale));
        }
        if (persist) {
            try {
                localStorage.setItem('taskimatic:font-scale', String(this.fontScale));
            } catch {}
        }
        this.updateFontSizeControls();
    }

    updateFontSizeControls() {
        const indicator = this.querySelector('.font-size-indicator');
        if (indicator) {
            indicator.textContent = `${Math.round((this.fontScale || 1.0) * 100)}%`;
        }
        const decBtn = this.querySelector('.font-size-dec');
        const incBtn = this.querySelector('.font-size-inc');
        const steps = [0.5, 0.6, 0.7, 0.85, 0.92, 1.0, 1.15, 1.3, 1.5, 1.75, 2.0, 2.25, 2.5, 2.75, 3.0];
        if (decBtn) decBtn.disabled = (this.fontScale || 1.0) <= steps[0];
        if (incBtn) incBtn.disabled = (this.fontScale || 1.0) >= steps[steps.length - 1];
    }

    stepFontSize(direction) {
        const steps = [0.5, 0.6, 0.7, 0.85, 0.92, 1.0, 1.15, 1.3, 1.5, 1.75, 2.0, 2.25, 2.5, 2.75, 3.0];
        const current = this.fontScale || 1.0;
        if (direction < 0) {
            const nextIndex = steps.slice().reverse().findIndex(s => s < current - 0.01);
            if (nextIndex !== -1) {
                this.setFontScale(steps[steps.length - 1 - nextIndex]);
            }
        } else {
            const nextIndex = steps.findIndex(s => s > current + 0.01);
            if (nextIndex !== -1) {
                this.setFontScale(steps[nextIndex]);
            }
        }
    }

    bindSettingsEvents() {
        this.querySelector('.agent-tools-action')?.addEventListener('click', async () => {
            openAgentToolbench(window.taskimatic.agentTools);
        });
        const container = this.querySelector('.settings-menu-container');
        const settingsBtn = this.querySelector('.settings-button');
        const dropdown = this.querySelector('.settings-dropdown');
        const decBtn = this.querySelector('.font-size-dec');
        const incBtn = this.querySelector('.font-size-inc');

        if (settingsBtn && dropdown) {
            settingsBtn.addEventListener('click', (event) => {
                event.stopPropagation();
                const isOpen = !dropdown.hidden;
                dropdown.hidden = isOpen;
                settingsBtn.setAttribute('aria-expanded', String(!isOpen));
            });

            dropdown.addEventListener('click', (event) => {
                event.stopPropagation();
            });

            document.addEventListener('click', (event) => {
                if (!container?.contains(event.target) && !dropdown.hidden) {
                    dropdown.hidden = true;
                    settingsBtn.setAttribute('aria-expanded', 'false');
                }
            });

            document.addEventListener('keydown', (event) => {
                if (event.key === 'Escape' && !dropdown.hidden) {
                    dropdown.hidden = true;
                    settingsBtn.setAttribute('aria-expanded', 'false');
                    settingsBtn.focus();
                }
            });
        }

        if (decBtn) {
            decBtn.addEventListener('click', () => this.stepFontSize(-1));
        }
        if (incBtn) {
            incBtn.addEventListener('click', () => this.stepFontSize(1));
        }

        this.updateFontSizeControls();
        this.checkFirstRunLanguage();
    }

    checkFirstRunLanguage() {
        const choices = window.i18n?.firstRunChoices;
        if (!choices || choices.length <= 1) return;
        try {
            if (localStorage.getItem('taskimatic:language-chosen')) return;
        } catch {}

        const dialog = this.querySelector('#language-first-run-dialog');
        if (!dialog || typeof dialog.showModal !== 'function') return;

        const list = dialog.querySelector('.first-run-lang-list');
        if (!list) return;
        list.replaceChildren();

        let selected = window.i18n.currentLang || choices[0];
        for (const code of choices) {
            const langName = window.i18n.languages?.[code]?.Lang || code;
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `first-run-lang-btn ${code === selected ? 'active' : ''}`;
            btn.dataset.lang = code;
            btn.textContent = langName;
            btn.addEventListener('click', () => {
                selected = code;
                list.querySelectorAll('.first-run-lang-btn').forEach(b => {
                    b.classList.toggle('active', b.dataset.lang === selected);
                });
            });
            list.append(btn);
        }

        const confirmBtn = dialog.querySelector('#first-run-confirm-btn');
        if (confirmBtn) {
            confirmBtn.onclick = async () => {
                dialog.close();
                window.i18n.setStoredLanguage(selected);
                delete window.i18n.firstRunChoices;
                if (selected !== window.i18n.currentLang) {
                    await window.i18n.setLanguage(selected);
                    const url = new URL(location.href);
                    url.searchParams.set('lang', window.i18n.currentLang);
                    location.assign(url.href);
                }
            };
        }

        dialog.addEventListener('close', () => {
            window.i18n.setStoredLanguage(window.i18n.currentLang);
            delete window.i18n.firstRunChoices;
        }, { once: true });

        dialog.showModal();
    }

    bindEvents() {
        this.bindSettingsEvents();
        this.querySelector('.language-picker').addEventListener('change', async event => {
            const picker = event.currentTarget;
            picker.disabled = true;
            try {
                if (!await window.i18n.setLanguage(picker.value)) return;
                // Reload the shell so generated text, shadow DOM, and charts share one locale.
                const url = new URL(location.href);
                url.searchParams.set('lang', window.i18n.currentLang);
                location.assign(url.href);
            } catch (error) {
                picker.value = window.i18n.currentLang;
                this.toast(error.message);
            } finally { picker.disabled = false; }
        });
        this.querySelector('#brand-help').addEventListener('beforetoggle', (event) => {
            if (event.newState === 'open') this.positionBrandHelp();
        });
        this.bindPlanningEvents();
        this.bindAgentEvents();
        // Table and Tree are alternative layouts of one grouped view.
        for (const layout of ['table', 'tree']) {
            this.querySelector(`.${layout}-checkbox`).addEventListener('change', event => {
                this.tablePreferences.enabled = event.target.checked;
                if (event.target.checked) this.tablePreferences.layout = layout;
                this.saveTablePreferences();
                this.renderTasks();
            });
        }
        this.querySelector('.hierarchy-button').addEventListener('click', () => {
            this.querySelector('task-hierarchy-editor').show({ tasks: this.filteredTasks(), ...this.tablePreferences });
        });
        this.addEventListener('task-hierarchy-change', event => {
            Object.assign(this.tablePreferences, event.detail);
            this.saveTablePreferences();
            this.renderTasks();
        });
        // Table and Tree open a task in the shared edit dialog; closing it
        // returns focus to the task's row.
        this.addEventListener('task-table-open', event => {
            this.tableReturnTaskId = event.detail.id;
            this.openCalendarTask(event.detail.id);
        });
        this.addEventListener('task-table-filter', event => this.setAssociationFilter(event.detail));
        this.querySelector('.capture-input').addEventListener('input', (event) => {
            this.querySelector('.task-search').value = event.target.value;
            this.search = event.target.value.trim().toLowerCase();
            this.renderTasks();
        });
        this.querySelector('.capture-form').addEventListener('submit', async (event) => {
            event.preventDefault();
            const input = this.querySelector('.capture-input');
            const parsed = parseQuickTask(input.value);
            if (!parsed.text) { input.focus(); return; }
            if (this.associationFilter && !this.associationFilter.values && !(this.associationFilter.chartSelection && this.associationFilter.value === 'Unassigned') && !parsed.associations.some((item) => item.type === this.associationFilter.type && item.value === this.associationFilter.value)) {
                parsed.associations.push(cloneValue(this.associationFilter));
            }
            if (this.planFilter) parsed.planId = this.planFilter;
            await this.createTask(parsed);
            input.value = '';
            this.querySelector('.task-search').value = '';
            this.search = '';
            this.renderTasks();
            input.focus();
        });

        this.querySelectorAll('.nav-button').forEach((button) => button.addEventListener('click', () => {
            this.setMainView('tasks');
            this.statusFilter = button.dataset.status;
            this.querySelectorAll('.nav-button').forEach((candidate) => candidate.classList.toggle('active', candidate === button));
            this.renderTasks();
        }));
        this.querySelector('.task-search').addEventListener('searcher:on-now', (event) => { this.onNow = event.detail.active; this.renderTasks(); });
        this.querySelector('.task-search').addEventListener('searcher:input', (event) => { this.search = event.detail.query.toLowerCase(); this.renderTasks(); });
        this.querySelector('.task-search').addEventListener('searcher:search', (event) => { this.search = event.detail.query.toLowerCase(); this.renderTasks(); });
        this.querySelector('.main-sort').addEventListener('task-sort-change', (event) => {
            this.sortKey = event.detail.sortKey;
            this.sortDir = event.detail.sortDir;
            this.renderTasks();
        });
        this.addEventListener('calendar:task-open', event => this.openCalendarTask(event.detail.taskId));
        const taskDialog = this.querySelector('#calendar-task-dialog');
        taskDialog.querySelector('[data-close-calendar-task]').addEventListener('click', () => taskDialog.close());
        taskDialog.addEventListener('click', event => {
            if (event.target !== taskDialog) return;
            const bounds = taskDialog.getBoundingClientRect();
            if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) taskDialog.close();
        });
        // Ctrl/Cmd+Enter finishes editing: the text area saves on blur, then the dialog closes.
        taskDialog.addEventListener('keydown', event => {
            if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') taskDialog.close();
        });
        taskDialog.addEventListener('close', () => {
            // Blur the focused field first so a pending debounced edit is saved
            // before the editor is removed.
            taskDialog.querySelector('task-item')?.shadowRoot?.activeElement?.blur();
            this.calendarTaskId = null;
            taskDialog.querySelector('.calendar-task-editor').replaceChildren();
            const returnId = this.tableReturnTaskId;
            this.tableReturnTaskId = null;
            if (returnId && this.taskTable.isConnected) this.taskTable.focusTask(returnId);
        });
        this.querySelectorAll('.today-sort').forEach(controls => {
            controls.addEventListener('task-sort-change', (event) => {
                const { sortKey, sortDir } = event.detail;
                this.querySelectorAll('.today-sort').forEach(other => {
                    if (other !== controls) other.setSort(sortKey, sortDir);
                });
                this.renderTodayTasks();
            });
        });
        this.querySelector('today-time').addEventListener('today-time-change', event => {
            this.todayTaskColors = new Map(event.detail.tasks.map(task => [task.id, task.color]));
            this.querySelector('#times-connector').taskSchedule = event.detail.schedule;
            this.querySelectorAll('task-item').forEach(item => {
                item.backgroundColor = this.todayTaskColors.get(item.dataset.taskId) || '';
            });
        });

        // Lock In toggles and modal
        this.querySelector('lock-in-controls').addEventListener('lock-in:change', event => {
            this.setProtectPlan(event.detail.plan);
        });
        this.updateProtectPlanButtons();

        this.bindProtectModal(this.querySelector('#protect-modal'));
        this.querySelector('.active-filter button').addEventListener('click', () => { this.planFilter = null; this.setAssociationFilter(null); });
        this.querySelector('.pip-action').addEventListener('click', () => this.openPipWindow());
        this.querySelector('backup-tracker').addEventListener('backup-request', () => this.requestDataTransfer('export'));
        this.querySelector('.download-action').addEventListener('click', () => this.downloadApp());
        this.querySelector('.import-action').addEventListener('click', () => this.requestDataTransfer('import'));
        const transferDialog = this.querySelector('.data-transfer-dialog');
        const includeFiles = transferDialog.querySelector('.include-associated-files');
        includeFiles.addEventListener('change', () => {
            transferDialog.querySelector('.data-transfer-hint').textContent = includeFiles.checked
                ? t('ui.text.zipDataFileHint')
                : t('ui.text.jsonDataFileHint');
        });
        transferDialog.querySelector('.data-transfer-cancel').addEventListener('click', () => transferDialog.close());
        transferDialog.querySelector('.data-transfer-ok').addEventListener('click', () => {
            transferDialog.close();
            this.performDataTransfer(this.dataTransferAction, includeFiles.checked);
        });
        const clearDialog = this.querySelector('.clear-data-dialog');
        this.querySelector('.clear-data-action').addEventListener('click', () => clearDialog.showModal());
        clearDialog.querySelector('.clear-data-no').addEventListener('click', () => clearDialog.close());
        clearDialog.querySelector('.clear-data-yes').addEventListener('click', async event => {
            event.currentTarget.disabled = true;
            try {
                await this.enqueueMutation(async () => {
                    await this.repository.replaceWorkspace(Object.fromEntries(WORKSPACE_COLLECTIONS.map(kind => [kind, []])));
                    if (navigator.storage?.getDirectory) {
                        const root = await navigator.storage.getDirectory();
                        try { const app = await root.getDirectoryHandle('taskimatic'); await app.removeEntry('FileRepo', { recursive: true }); }
                        catch (error) { if (error.name !== 'NotFoundError') throw error; }
                    }
                    for (const key of Object.keys(localStorage)) if (/^taskimatic[:-]/i.test(key)) localStorage.removeItem(key);
                    localStorage.setItem('taskimatic:skip-seed', 'true');
                    window.i18n?.setCookie?.('taskimatic_lang', '', -1);
                });
                location.reload();
            } catch (error) { this.toast(t('ui.text.dataTransferFailed', {action: 'clear', error: error.message})); event.currentTarget.disabled = false; clearDialog.close(); }
        });
        this.querySelector('.import-input').addEventListener('change', async (event) => {
            const [file] = event.target.files;
            if (!file) return;
            try {
                await this.importDataFile(file);
                this.toast(t('ui.text.importedTasksFromValue0', { value0: file.name }));
            } catch (error) {
                console.error('Taskimatic import failed.', error);
                this.toast(t('ui.text.importFailedValue0', { value0: error.message }));
            } finally { event.target.value = ''; }
        });

        // Drawer interactions
        this.bindTodayTabDrag();
        this.bindLockInPill();
        this.querySelector('#lock-in-pill').addEventListener('click', (event) => {
            if (this.suppressLockInPillClick && event.detail !== 0) {
                this.suppressLockInPillClick = false;
                return;
            }
            this.setLockInEnabled(!this.lockInEnabled);
        });
        this.querySelector('#today-tab').addEventListener('click', (event) => {
            if (this.suppressTodayTabClick && event.detail !== 0) {
                this.suppressTodayTabClick = false;
                return;
            }
            this.toggleDrawer('today');
        });
        this.querySelector('.today-capture').addEventListener('submit', async event => {
            event.preventDefault();
            const form = event.currentTarget;
            const input = form.querySelector('input');
            const status = this.querySelector('.today-capture-status');
            const task = parseQuickTask(input.value);
            if (!task.text) { input.focus(); return; }
            const button = form.querySelector('button');
            button.disabled = true;
            try {
                await this.createTask({ ...task, today: true });
                input.value = '';
                status.textContent = t('ui.text.taskAdded');
                input.focus();
            } catch (error) {
                status.textContent = error.message;
            } finally { button.disabled = false; }
        });
        this.querySelector('#today-close').addEventListener('click', () => this.closeDrawers());
        this.querySelector('#associations-tab')?.addEventListener('click', () => this.toggleDrawer('associations'));
        this.querySelector('#insights-tab')?.addEventListener('click', () => this.toggleDrawer('insights'));
        this.querySelector('#associations-close')?.addEventListener('click', () => this.closeDrawers());
        this.querySelector('#insights-close')?.addEventListener('click', () => this.closeDrawers());
        this.querySelector('#drawer-scrim')?.addEventListener('click', () => this.closeDrawers());

        this.addEventListener('task-text-change', (event) => this.tools.call('updateTask', { id: event.detail.id, patch: { text: event.detail.text } }, { quiet: true, source: event.target }));
        this.addEventListener('task-notes-change', (event) => this.tools.call('updateTask', { id: event.detail.id, patch: { notes: event.detail.notes } }, { quiet: true, source: event.target }));
        this.addEventListener('task-status-toggle', async (event) => {
            const task = this.tasks.find((item) => item.id === event.detail.id);
            if (task) await this.tools.call('updateTask', { id: task.id, patch: { status: task.status === 'done' ? 'open' : 'done' } });
        });
        this.addEventListener('task-today-change', (event) => this.tools.call('updateTask', { id: event.detail.id, patch: { today: event.detail.today } }));
        this.addEventListener('task-priority-change', (event) => this.tools.call('setTaskPriority', { id: event.detail.id, priority: event.detail.priority }));
        this.addEventListener('task-tabled-change', (event) => this.tools.call('updateTask', { id: event.detail.id, patch: { tabled: event.detail.tabled } }));
        this.addEventListener('task-timer-toggle', async (event) => {
            const task = this.tasks.find((item) => item.id === event.detail.id);
            const actor = TIMER_ACTORS.includes(event.detail.actor) ? event.detail.actor : 'human';
            await this.tools.call(task?.activeTimers?.[actor] ? 'stopTimer' : 'startTimer', { id: event.detail.id, actor });
        });
        this.addEventListener('task-association-add', (event) => this.tools.call('addTaskAssociation', { id: event.detail.id, association: event.detail.association }));
        this.addEventListener('task-association-remove', (event) => this.tools.call('removeTaskAssociation', { id: event.detail.id, association: event.detail.association }));
        this.addEventListener('task-session-update', (event) => this.tools.call('updateSession', { id: event.detail.id, sessionId: event.detail.sessionId, patch: { startedAt: event.detail.startedAt, endedAt: event.detail.endedAt } }));
        this.addEventListener('task-session-delete', (event) => this.tools.call('deleteSession', { id: event.detail.id, sessionId: event.detail.sessionId }));
        this.addEventListener('task-chart-navigate', (event) => this.revealTask(event.detail.id));
        this.addEventListener('task-chart-filter', (event) => {
            this.setMainView('tasks');
            this.statusFilter = 'all';
            this.onNow = false;
            this.querySelector('.task-search').onNow = false;
            this.planFilter = null;
            this.search = '';
            const searcher = this.querySelector('.task-search');
            if (searcher) searcher.value = '';
            this.querySelectorAll('.nav-button').forEach((button) => {
                button.classList.toggle('active', button.dataset.status === 'all');
            });
            this.closeDrawers();
            const association = { ...event.detail, chartSelection: true };
            const synthetic = association.values || association.value === 'Unassigned';
            if (synthetic) this.updateLocationHash(null);
            this.setAssociationFilter(association, { updateUrl: !synthetic });
            this.querySelector('.list-toolbar')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
        this.addEventListener('task-delete', (event) => this.tools.call('deleteTask', { id: event.detail.id }));
    }

    saveTablePreferences() {
        try { localStorage.setItem('taskimatic-table-preferences', JSON.stringify(this.tablePreferences)); }
        catch (error) { this.toast(t('ui.text.tableSettingsWillLastForThisSessionOnly')); }
    }

    sortedTasks(tasks = this.tasks, sortKey = this.sortKey, sortDir = this.sortDir) {
        const dir = sortDir === 'desc' ? -1 : 1;
        const now = Date.now();
        return [...tasks].sort((a, b) => {
            const aRunning = TIMER_ACTORS.some((actor) => a.activeTimers?.[actor]);
            const bRunning = TIMER_ACTORS.some((actor) => b.activeTimers?.[actor]);
            if (sortKey === 'default') {
                const aPriority = a.priority ?? Infinity;
                const bPriority = b.priority ?? Infinity;
                if (aPriority !== bPriority) return aPriority - bPriority;
                if (aRunning !== bRunning) return aRunning ? -1 : 1;
                return a.text.localeCompare(b.text, undefined, { sensitivity: 'base', numeric: true });
            }
            if (sortKey === 'name') {
                return dir * a.text.localeCompare(b.text, undefined, { sensitivity: 'base', numeric: true });
            }
            if (sortKey === 'age') {
                const ageDifference = Date.parse(b.createdAt) - Date.parse(a.createdAt);
                if (ageDifference) return dir * ageDifference;
                return a.text.localeCompare(b.text, undefined, { sensitivity: 'base', numeric: true });
            }
            if (sortKey === 'time') {
                const aDur = durationForTask(a, null, true, now);
                const bDur = durationForTask(b, null, true, now);
                if (aDur !== bDur) return dir * (aDur - bDur);
                return a.text.localeCompare(b.text, undefined, { sensitivity: 'base', numeric: true });
            }
            if (sortKey === 'human' || sortKey === 'agent') {
                const actor = sortKey;
                const aDur = durationForTask(a, actor, false);
                const bDur = durationForTask(b, actor, false);
                return dir * (aDur - bDur);
            }
            if (sortKey === 'lastActive') {
                const aTime = a.updatedAt ? Date.parse(a.updatedAt) : 0;
                const bTime = b.updatedAt ? Date.parse(b.updatedAt) : 0;
                return dir * (aTime - bTime);
            }
            if (sortKey === 'priority') {
                const aPriority = a.priority ?? Infinity;
                const bPriority = b.priority ?? Infinity;
                return dir * (aPriority - bPriority);
            }
            return 0;
        });
    }

    filteredTasks() {
        return this.sortedTasks().filter((task) => {
            if (this.onNow && !TIMER_ACTORS.some(actor => task.activeTimers?.[actor])) return false;
            if (this.statusFilter === 'active' && !isActiveTask(task)) return false;
            if (this.statusFilter === 'open' && (task.status !== 'open' || task.tabled)) return false;
            if (this.statusFilter === 'tabled' && !task.tabled) return false;
            if (this.statusFilter === 'done' && task.status !== 'done') return false;
            if (this.planFilter && task.planId !== this.planFilter) return false;
            if (this.associationFilter) {
                const filter = this.associationFilter;
                const values = filter.values || [filter.value];
                const matches = task.associations.some((item) => item.type === filter.type && values.includes(item.value));
                const unassigned = filter.chartSelection && values.includes('Unassigned') && !task.associations.some((item) => item.type === filter.type);
                if (!matches && !unassigned) return false;
            }
            if (this.search) {
                const haystack = `${task.text} ${task.notes} ${task.prompts} ${task.associations.map((item) => `${item.type} ${item.value}`).join(' ')}`.toLowerCase();
                if (!haystack.includes(this.search)) return false;
            }
            return true;
        });
    }

    associationFromHash(hash = window.location.hash) {
        const match = /^#([^=]+)=(.*)$/.exec(hash || '');
        if (!match) return null;
        try {
            const type = canonicalType(decodeURIComponent(match[1]));
            const value = cleanString(decodeURIComponent(match[2]), 120);
            return type && value ? { type, value } : null;
        } catch (error) {
            return null;
        }
    }

    updateLocationHash(association) {
        const hash = association
            ? `#${encodeURIComponent(association.type)}=${encodeURIComponent(association.value)}`
            : '';
        const url = `${window.location.pathname}${window.location.search}${hash}`;
        try {
            window.history.pushState(null, '', url);
        } catch (error) {
            // Some contexts (e.g. file://) reject pushState; assigning the hash still deep-links.
            if (window.location.hash !== hash) window.location.hash = hash;
        }
    }

    setAssociationFilter(association, { updateUrl = true } = {}) {
        this.associationFilter = association;
        if (updateUrl) this.updateLocationHash(association);
        this.renderAll();
    }

    setPlanFilter(planId) {
        this.planFilter = planId;
        this.renderAll();
    }

    revealAssociation(association) {
        const [normalized] = normalizeAssociations([association]);
        if (!normalized) return;
        this.setAssociationFilter(normalized);
        this.querySelector('.list-toolbar')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        window.focus();
    }

    revealTask(taskId) {
        this.setMainView('tasks');
        const task = this.tasks.find((item) => item.id === taskId);
        if (!task) return;
        this.onNow = false;
        this.querySelector('.task-search').onNow = false;
        this.statusFilter = task.tabled ? 'tabled' : task.status === 'done' ? 'done' : 'open';
        this.associationFilter = null;
        this.planFilter = null;
        this.search = '';
        this.updateLocationHash(null);
        const searcher = this.querySelector('.task-search');
        if (searcher) searcher.value = '';
        this.querySelectorAll('.nav-button').forEach((button) => {
            button.classList.toggle('active', button.dataset.status === this.statusFilter);
        });
        this.renderAssociations();
        this.renderTasks();
        requestAnimationFrame(() => {
            if (this.tablePreferences.enabled) {
                this.tableReturnTaskId = taskId;
                this.openCalendarTask(taskId);
                window.focus();
                return;
            }
            const element = [...this.querySelectorAll('task-item')].find((item) => item.dataset.taskId === taskId);
            if (!element) return;
            element.setAttribute('attention', '');
            element.scrollIntoView({ behavior: 'smooth', block: 'center' });
            element.shadowRoot?.querySelector('.text')?.focus({ preventScroll: true });
            setTimeout(() => element.removeAttribute('attention'), 1700);
            window.focus();
        });
    }

    renderAll() {
        this.syncCalendarTaskDialog();
        this.renderCounts();
        this.renderAssociations();
        this.renderPlansNav();
        this.renderStats();
        this.renderTasks();
        this.renderTodayTasks();
        this.renderPlanning();
        this.renderAgents();
        this.syncTodayDrawer();
        this.querySelector('task-visualization').tasks = this.tasks;
        this.renderPipWindow();
        const renderedAt = Date.now();
        this.lastClockTickAt = renderedAt;
        if (this.isMainFocused()) {
            const dayKey = currentDay(renderedAt).key;
            this.lastMainClockMinute = Math.floor(renderedAt / 60000);
            if (this.querySelector('.date-stamp')?.dataset.day === dayKey) this.lastMainClockDay = dayKey;
        }
        this.syncClock(false);
    }

    async openPipWindow() {
        if (!('documentPictureInPicture' in window)) {
            this.toast(t('ui.text.miniWindowRequiresABrowserWithDocumentPictureInPictureSupport'));
            return null;
        }
        if (this.pipWindow && !this.pipWindow.closed) {
            this.pipWindow.focus();
            return this.pipWindow;
        }
        try {
            const pipWindow = await window.documentPictureInPicture.requestWindow({ width: 420, height: 620 });
            this.pipWindow = pipWindow;
            pipWindow.document.documentElement.lang = 'en';
            pipWindow.document.documentElement.style.setProperty('--font-scale', String(this.fontScale || 1.0));
            installSearcherElement(pipWindow);
            installLockInControls(pipWindow);
            pipWindow.document.head.innerHTML = `
                <meta charset="UTF-8">
                <meta name="viewport" content="width=device-width, initial-scale=1.0">
                <title>${escapeHTML(t('ui.text.miniTaskimatic'))}</title>
                <style>
                    :root {
                        --paper: #f3efe4; --panel: #fffdf7; --ink: #18242b; --muted: #697177; --line: #cfc8b8; --accent: #e65135; --green: #28785c; --blue: #315f91; color-scheme: light;
                        --font-scale: 1;
                        --font-3xs: calc(8px * var(--font-scale, 1));
                        --font-2xs: calc(9px * var(--font-scale, 1));
                        --font-xs: calc(10px * var(--font-scale, 1));
                        --font-sm: calc(11px * var(--font-scale, 1));
                        --font-md: calc(12px * var(--font-scale, 1));
                        --font-base: calc(13px * var(--font-scale, 1));
                        --font-lg: calc(14px * var(--font-scale, 1));
                        --font-xl: calc(16px * var(--font-scale, 1));
                        --font-2xl: calc(17px * var(--font-scale, 1));
                        --font-3xl: calc(18px * var(--font-scale, 1));
                        --font-4xl: calc(20px * var(--font-scale, 1));
                    }
                    * { box-sizing: border-box; }
                    body { min-width: 260px; margin: 0; background: var(--paper); color: var(--ink); font-family: Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; font-size: var(--font-base); }
                    button { min-height: 34px; height: auto; border: 1px solid var(--ink); border-radius: 8px; background: var(--panel); color: inherit; font: inherit; cursor: pointer; }
                    button:hover { background: var(--paper); color: var(--ink); }
                    button:focus-visible { outline: 3px solid rgba(49,95,145,.28); outline-offset: 2px; }
                    header { position: sticky; top: 0; z-index: 2; padding: 4px; border-bottom: 1px solid var(--ink); background: rgba(243,239,228,.96); }
                    .brand-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
                    h1 { margin: 0; font-size: var(--font-2xl); letter-spacing: -.03em; }
                    .live { display: inline-flex; align-items: center; gap: 6px; color: var(--green); font: 750 var(--font-xs) ui-monospace, monospace; text-transform: uppercase; }
                    .live::before { content: ''; width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
                    searcher-element { position: relative; display: block; width: 100%; margin-top: 11px; }
                    .searcher-field { position: relative; display: flex; align-items: center; gap: 6px; }
                    .searcher-field .searcher-input { min-width: 0; flex: 1; }
                    .searcher-on-now { flex: none; white-space: nowrap; min-height: 34px; height: auto; padding: 4px 8px; border: 1px solid var(--line); border-radius: 8px; background: var(--panel); color: var(--ink); font-size: var(--font-sm); cursor: pointer; }
                    .searcher-on-now[aria-pressed="true"] { background: var(--accent); color: white; border-color: var(--accent); }
                    .searcher-field::before { content: '⌕'; position: absolute; left: 11px; top: 6px; color: var(--muted); font-size: var(--font-3xl); pointer-events: none; }
                    .searcher-input { width: 100%; min-height: 34px; height: auto; border: 1px solid var(--line); border-radius: 8px; background: var(--panel); padding: 6px 9px 6px 32px; color: var(--ink); font: inherit; font-size: var(--font-md); }
                    .searcher-menu { position: absolute; z-index: 4; top: calc(100% + 5px); left: 0; right: 0; overflow: hidden; border: 1px solid var(--line); border-radius: 8px; background: var(--panel); box-shadow: 2px 2px 0 rgba(24,36,43,.12); }
                    .searcher-option { min-height: 32px; display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 5px; align-items: center; padding: 0 4px 0 9px; cursor: pointer; font-size: var(--font-md); }
                    .searcher-option:hover, .searcher-option:focus { background: #fff8e7; outline: 0; }
                    .searcher-query { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
                    .searcher-remove { min-width: 24px; min-height: 24px; border: 0; border-radius: 5px; background: transparent; color: var(--muted); cursor: pointer; font-size: var(--font-2xl); line-height: 1; }
                    .searcher-remove:hover { color: var(--accent); background: rgba(230,81,53,.1); }
                    .tabs { display: grid; grid-template-columns: 1fr 1fr; gap: 7px; margin-top: 4px; }
                    .tab { border-color: var(--line); box-shadow: none; font-size: var(--font-md); font-weight: 800; min-height: 34px; height: auto; }
                    .tab[aria-selected="true"] { border-color: var(--ink); background: var(--ink); color: white; }
                    button[role="tab"]:hover { background: var(--panel); color: var(--ink); }
                    main { display: grid; gap: 8px; padding: 12px 12px 60px; }
                    .task { position: relative; display: grid; gap: 9px; padding: 11px; border: 1px solid var(--line); border-radius: 10px; background: var(--panel); box-shadow: 2px 2px 0 rgba(24,36,43,.09); }
                    .task.running { border-left: 5px solid var(--accent); padding-left: 7px; }
                    .task.done { opacity: .7; }
                    .task-title { overflow-wrap: anywhere; font-size: var(--font-base); font-weight: 750; line-height: 1.35; }
                    .task-head { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: start; gap: 8px; }
                    .task-actions { display: flex; align-items: center; gap: 5px; }
                    .task-check { width: max(27px, 1.8em); min-width: 27px; min-height: 27px; height: auto; padding: 0; border-radius: 7px; background: transparent; font-weight: 900; font-size: var(--font-base); }
                    .task-check.checked { border-color: var(--green); background: var(--green); color: white; }
                    .priority-picker { display: inline-flex; align-items: center; gap: 3px; color: var(--muted); font: 750 var(--font-2xs)/1 ui-monospace, monospace; text-transform: uppercase; }
                    .priority-picker input { width: max(37px, 2.5em); min-height: 27px; height: auto; border: 1px solid var(--line); border-radius: 7px; background: var(--panel); color: var(--ink); text-align: center; font: 800 var(--font-sm)/1 ui-monospace, monospace; }
                    .chips { display: flex; flex-wrap: wrap; gap: 4px; }
                    .chip { min-height: 22px; height: auto; padding: 2px 8px; border: 1px solid color-mix(in srgb, var(--chip-color, var(--line)) 55%, transparent); border-radius: 999px; background: color-mix(in srgb, var(--chip-color, var(--line)) 10%, transparent); color: var(--chip-color, var(--muted)); font: 750 var(--font-2xs)/1 ui-monospace, monospace; }
                    .chip:hover { background: color-mix(in srgb, var(--chip-color, var(--line)) 20%, transparent); }
                    .task-meta { color: var(--muted); font: 650 var(--font-xs)/1.3 ui-monospace, monospace; }
                    .controls { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
                    .timer { min-width: 0; min-height: 28px; height: auto; border-color: var(--blue); background: var(--blue); color: white; font: 750 var(--font-xs)/1 ui-monospace, monospace; padding: 4px 6px; }
                    .timer.running { border-color: var(--accent); background: var(--accent); }
                    .human.timer.running { background: var(--green); }
                    lock-in-controls { margin-top: 9px; }
                    .pip-controls { display: grid; grid-template-columns: 1fr; gap: 7px; margin-top: -8px; }
                    .restore { grid-column: 1 / -1; font-size: var(--font-sm); font-weight: 800; min-height: 34px; height: auto; }
                    .empty { padding: 38px 18px; border: 1px dashed #a9a292; border-radius: 10px; color: var(--muted); text-align: center; font-size: var(--font-md); line-height: 1.5; }
                </style>`;
            pipWindow.document.body.innerHTML = `<header><div class="brand-row"><h1>${escapeHTML(t('ui.text.taskimatic'))}</h1><span class="live">${escapeHTML(t('ui.text.live'))}</span></div>` +
                `<div class="pip-controls"><searcher-element on-now-filter class="pip-search" aria-label="${escapeHTML(t('ui.text.searchTasksInMiniWindow'))}"></searcher-element></div><lock-in-controls></lock-in-controls><div class="tabs" role="tablist"></div></header><main></main><button type="button" class="lock-in-pill" id="lock-in-pill" aria-pressed="false">${escapeHTML(t('ui.text.lockIn3'))} <span class="lock-in-emoji">🔓</span></button>`;
            // Clone the shared stylesheet, including the embedded style in portable downloads.
            const sharedPillStyles = document.getElementById('lock-in-pill-styles');
            const pipPillStyles = sharedPillStyles.cloneNode(true);
            if (sharedPillStyles.href) pipPillStyles.href = sharedPillStyles.href;
            pipWindow.document.head.append(pipPillStyles);
            const mainPillStyle = window.getComputedStyle(this.querySelector('#lock-in-pill'));
            const pipPill = pipWindow.document.querySelector('#lock-in-pill');
            for (const property of ['--panel', '--ink', '--muted', '--accent', '--chalk', '--font-scale', '--font-sm', '--font-5xl']) {
                pipPill.style.setProperty(property, mainPillStyle.getPropertyValue(property));
            }
            this.bindLockInPill(pipWindow);
            pipWindow.document.querySelector('#lock-in-pill').addEventListener('click', event => {
                if (this.suppressPipLockInPillClick && event.detail !== 0) {
                    this.suppressPipLockInPillClick = false;
                    return;
                }
                this.setLockInEnabled(!this.lockInEnabled);
            });
            pipWindow.addEventListener('resize', () => this.positionLockInPill(pipWindow));
            pipWindow.document.querySelector('lock-in-controls').addEventListener('lock-in:change', event => {
                this.setProtectPlan(event.detail.plan);
            });
            this.updateProtectPlanButtons();
            pipWindow.document.querySelector('searcher-element.pip-search').addEventListener('searcher:input', (event) => {
                this.pipSearch = event.detail.query.toLowerCase();
                this.renderPipWindow();
            });
            pipWindow.document.querySelector('searcher-element.pip-search').addEventListener('searcher:search', (event) => {
                this.pipSearch = event.detail.query.toLowerCase();
                this.renderPipWindow();
            });
            const pipSearcher = pipWindow.document.querySelector('.pip-search');
            pipSearcher.onNow = Boolean(this.pipOnNow);
            pipSearcher.addEventListener('searcher:on-now', event => {
                this.pipOnNow = event.detail.active;
                this.renderPipWindow();
            });
            const protectStyles = document.querySelector('#protect-modal-styles');
            const pipProtectStyles = protectStyles.cloneNode(true);
            if (protectStyles.tagName === 'LINK') pipProtectStyles.href = protectStyles.href;
            pipWindow.document.head.append(pipProtectStyles);
            this.syncPipProtectModal();
            pipWindow.addEventListener('keydown', this.handleGlobalKeyDown);
            pipWindow.addEventListener('focus', this.handleClockStateChange);
            pipWindow.addEventListener('blur', this.handleClockStateChange);
            pipWindow.addEventListener('pagehide', () => {
                this.pipWindow = null;
                this.pipClockElements.clear();
                const button = this.querySelector('.pip-action');
                if (button) { button.setAttribute('aria-pressed', 'false'); button.textContent = t('ui.text.miniMe'); }
                this.syncClock();
            }, { once: true });
            const button = this.querySelector('.pip-action');
            button.setAttribute('aria-pressed', 'true');
            button.textContent = t('ui.text.miniMeOut');
            this.renderPipWindow();
            this.syncClock();
            return pipWindow;
        } catch (error) {
            this.pipWindow = null;
            this.toast(t('ui.text.couldNotOpenMiniWindowValue0', { value0: error.message }));
            return null;
        }
    }

    renderPipWindow() {
        const pipWindow = this.pipWindow;
        if (!pipWindow || pipWindow.closed) return;
        const pipDocument = pipWindow.document;
        const tabs = pipDocument.querySelector('.tabs');
        const list = pipDocument.querySelector('main');
        if (!tabs || !list) return;
        pipDocument.querySelector('.pip-search').onNow = Boolean(this.pipOnNow);
        const now = Date.now();
        this.pipClockElements.clear();
        const matchesPipSearch = (task) => !this.pipSearch || `${task.text} ${task.notes || ''} ${task.prompts || ''}`.toLowerCase().includes(this.pipSearch);
        const sortTasksForPip = (taskList) => {
            const baseSorted = this.sortedTasks(this.pipOnNow ? taskList.filter(task => TIMER_ACTORS.some(actor => task.activeTimers?.[actor])) : taskList);
            if (!this.pipOnNow) return baseSorted;

            return [...baseSorted].sort((a, b) => {
                const aHuman = Boolean(a.activeTimers?.human);
                const bHuman = Boolean(b.activeTimers?.human);
                if (aHuman && !bHuman) return -1;
                if (!aHuman && bHuman) return 1;
                if (aHuman && bHuman) {
                    const aTime = Date.parse(a.activeTimers.human) || 0;
                    const bTime = Date.parse(b.activeTimers.human) || 0;
                    if (aTime !== bTime) return aTime - bTime;
                }

                const aAgent = Boolean(a.activeTimers?.agent);
                const bAgent = Boolean(b.activeTimers?.agent);
                if (aAgent && !bAgent) return -1;
                if (!aAgent && bAgent) return 1;
                if (aAgent && bAgent) {
                    const aTime = Date.parse(a.activeTimers.agent) || 0;
                    const bTime = Date.parse(b.activeTimers.agent) || 0;
                    if (aTime !== bTime) return aTime - bTime;
                }

                return 0;
            });
        };
        const plannedTasks = sortTasksForPip(this.tasks.filter((task) => task.status === 'open' && !task.tabled && matchesPipSearch(task)));
        const activeTasks = plannedTasks.filter(isActiveTask);
        const tabledTasks = sortTasksForPip(this.tasks.filter((task) => task.tabled && matchesPipSearch(task)));
        const views = [
            { id: 'active', label: t('ui.text.active'), tasks: activeTasks },
            { id: 'open', label: t('ui.text.planned'), tasks: plannedTasks },
            { id: 'tabled', label: t('ui.text.tabled'), tasks: tabledTasks }
        ];
        tabs.replaceChildren();
        for (const view of views) {
            const tab = pipDocument.createElement('button');
            tab.type = 'button';
            tab.className = 'tab';
            tab.setAttribute('role', 'tab');
            tab.setAttribute('aria-selected', String(this.pipTab === view.id));
            tab.textContent = `${view.label} ${view.tasks.length}`;
            tab.addEventListener('click', () => { this.pipTab = view.id; this.renderPipWindow(); });
            tabs.append(tab);
        }
        const tasks = views.find((view) => view.id === this.pipTab)?.tasks || plannedTasks;
        list.replaceChildren();
        if (!tasks.length) {
            const empty = pipDocument.createElement('div');
            empty.className = 'empty';
            empty.textContent = this.pipTab === 'tabled' ? t('ui.text.noTabledTasks') : t('ui.text.noActiveTasks');
            list.append(empty);
            return;
        }
        for (const task of tasks) {
            const runningActors = TIMER_ACTORS.filter((actor) => task.activeTimers?.[actor]);
            const row = pipDocument.createElement('article');
            row.className = `task${runningActors.length ? ' running' : ''}${task.status === 'done' ? ' done' : ''}`;
            const head = pipDocument.createElement('div');
            head.className = 'task-head';
            const title = pipDocument.createElement('div');
            title.className = 'task-title';
            title.textContent = task.text;
            const taskActions = pipDocument.createElement('div');
            taskActions.className = 'task-actions';
            const complete = pipDocument.createElement('button');
            const done = task.status === 'done';
            complete.type = 'button';
            complete.className = `task-check${done ? ' checked' : ''}`;
            complete.textContent = done ? '✓' : '';
            complete.title = done ? t('ui.text.reopenTask') : t('ui.text.completeTask');
            complete.setAttribute('aria-label', `${done ? t('ui.text.reopen') : t('ui.text.complete')} ${task.text}`);
            complete.addEventListener('click', () => this.updateTask(task.id, { status: done ? 'open' : 'done' }));
            const priority = pipDocument.createElement('label');
            priority.className = 'priority-picker';
            priority.textContent = t('ui.text.priority');
            const priorityInput = pipDocument.createElement('input');
            priorityInput.type = 'number';
            priorityInput.min = '1';
            priorityInput.max = String(this.priorityLimitFor(task.id));
            priorityInput.step = '1';
            priorityInput.inputMode = 'numeric';
            priorityInput.value = task.priority ?? '';
            priorityInput.disabled = done;
            priorityInput.setAttribute('aria-label', t('ui.text.priorityForValue01IsHighest', { value0: task.text }));
            priorityInput.addEventListener('change', () => {
                const raw = priorityInput.value.trim();
                this.setTaskPriority(task.id, raw === '' ? null : Number(raw));
            });
            priority.append(priorityInput);
            taskActions.append(complete, priority);
            head.append(title, taskActions);
            row.append(head);
            if (task.associations.length) {
                const chips = pipDocument.createElement('div');
                chips.className = 'chips';
                for (const association of task.associations) {
                    const chip = pipDocument.createElement('button');
                    chip.type = 'button';
                    chip.className = 'chip';
                    chip.style.setProperty('--chip-color', colorFor(association.type));
                    const displayValue = association.type === 'file' ? fileAssociationName(association) : association.value;
                    chip.textContent = `${association.type}: ${displayValue}`;
                    const hint = t('ui.text.showValue0Value1InTheMainWindow', { value0: association.type, value1: displayValue });
                    chip.title = hint;
                    chip.setAttribute('aria-label', hint);
                    chip.addEventListener('click', () => this.revealAssociation(association));
                    chips.append(chip);
                }
                row.append(chips);
            }
            const meta = pipDocument.createElement('div');
            meta.className = 'task-meta';
            meta.textContent = runningActors.length
                ? t('ui.text.runningSummary', { timers: runningActors.map(actor => `${uiLabel(actor)} ${formatDuration(durationForTask(task, actor, true, now))}`).join(' · ') })
                : t('ui.text.humanValue0AgentValue1', { value0: formatDuration(durationForTask(task, 'human', true, now), true), value1: formatDuration(durationForTask(task, 'agent', true, now), true) });
            const controls = pipDocument.createElement('div');
            controls.className = 'controls';
            const clockElements = { task, meta, timers: new Map() };
            if (this.pipTab === 'tabled') {
                const restore = pipDocument.createElement('button');
                restore.type = 'button';
                restore.className = 'restore';
                restore.textContent = t('ui.text.moveToActive');
                restore.addEventListener('click', () => this.updateTask(task.id, { tabled: false }));
                controls.append(restore);
            } else {
                for (const actor of TIMER_ACTORS) {
                    const running = Boolean(task.activeTimers?.[actor]);
                    const timer = pipDocument.createElement('button');
                    timer.type = 'button';
                    timer.className = `${actor} timer${running ? ' running' : ''}`;
                    timer.textContent = `${running ? '■' : '▶'} ${uiLabel(actor, true)} ${formatDuration(durationTodayForTask(task, actor, now))}`;
                    timer.setAttribute('aria-label', t('ui.text.value0Value1TimerForValue2', { value0: running ? t('ui.text.stop') : t('ui.text.start'), value1: uiLabel(actor), value2: task.text }));
                    timer.addEventListener('click', () => running ? this.stopTimer(task.id, actor) : this.startTimer(task.id, actor));
                    controls.append(timer);
                    clockElements.timers.set(actor, timer);
                }
            }
            row.append(meta, controls);
            list.append(row);
            this.pipClockElements.set(task.id, clockElements);
        }
    }

    updatePipClocks(now = Date.now()) {
        for (const { task, meta, timers } of this.pipClockElements.values()) {
            const runningActors = TIMER_ACTORS.filter((actor) => task.activeTimers?.[actor]);
            if (!runningActors.length) continue;
            setText(
                meta,
                t('ui.text.runningSummary', { timers: runningActors.map(actor => `${uiLabel(actor)} ${formatDuration(durationForTask(task, actor, true, now))}`).join(' · ') })
            );
            for (const actor of runningActors) {
                setText(
                    timers.get(actor),
                    `■ ${uiLabel(actor, true)} ${formatDuration(durationTodayForTask(task, actor, now))}`
                );
            }
        }
    }

    renderTasks() {
        const tasks = this.filteredTasks();
        const list = this.querySelector('.task-list');
        const heading = this.statusFilter === 'all' ? t('ui.text.all') : this.statusFilter === 'done' ? t('ui.text.completedTasks') : this.statusFilter === 'tabled' ? t('ui.text.tabledTasks') : this.statusFilter === 'active' ? t('ui.text.activeTasks') : t('ui.text.plannedTasks');
        this.querySelector('.list-heading h2').textContent = heading;
        this.querySelector('.list-count').textContent = t('ui.text.shown', { count: tasks.length });
        const hierarchyButton = this.querySelector('.hierarchy-button');
        hierarchyButton.hidden = !this.tablePreferences.enabled;
        this.querySelector('.table-checkbox').checked = this.tablePreferences.enabled && this.tablePreferences.layout === 'table';
        this.querySelector('.tree-checkbox').checked = this.tablePreferences.enabled && this.tablePreferences.layout === 'tree';
        hierarchyButton.textContent = this.tablePreferences.selected || t('ui.text.hierarchy');
        const filterBar = this.querySelector('.active-filter');
        const filterPlan = this.planFilter ? this.plans.find(plan => plan.id === this.planFilter) : null;
        filterBar.hidden = !this.associationFilter && !filterPlan;
        const filterBits = [];
        if (filterPlan) filterBits.push(t('ui.text.planFilter', { plan: filterPlan.text }));
        if (this.associationFilter) filterBits.push(`${this.associationFilter.type}: ${this.associationFilter.type === 'file' ? fileAssociationName(this.associationFilter) : this.associationFilter.value}`);
        filterBar.querySelector('span').textContent = filterBits.join(' · ');
        // Keep keyboard focus on the same Table/Tree row across a redraw.
        const focusedTaskId = this.taskTable.shadowRoot.activeElement?.dataset?.taskId;
        list.replaceChildren();
        if (this.tablePreferences.enabled && tasks.length) {
            const preset = this.tablePreferences.presets.find(item => item.name === this.tablePreferences.selected);
            this.taskTable.setData(tasks, preset?.order ?? null, this.tablePreferences.layout);
            list.append(this.taskTable);
            if (focusedTaskId) this.taskTable.focusTask(focusedTaskId);
        }
        if (!this.tablePreferences.enabled && tasks.some(task => task.today)) {
            for (const [name, members] of [[t('ui.text.today'), tasks.filter(task => task.today)], [t('ui.text.otherTasks'), tasks.filter(task => !task.today)]]) {
                if (!members.length) continue;
                const group = document.createElement('section');
                group.className = 'task-group';
                group.setAttribute('aria-label', name);
                const title = document.createElement('h3');
                title.className = 'task-group-heading';
                title.textContent = `${name} · ${members.length}`;
                const items = document.createElement('div');
                items.className = 'task-group-list';
                members.forEach(task => items.append(this.createTaskItem(task)));
                group.append(title, items);
                list.append(group);
            }
        } else {
            if (!this.tablePreferences.enabled) tasks.forEach(task => list.append(this.createTaskItem(task)));
        }
        if (!tasks.length) {
            const empty = document.createElement('div');
            empty.className = 'empty-state';
            const mark = document.createElement('div');
            mark.className = 'empty-mark';
            mark.textContent = this.tasks.length ? '⌕' : '✓';
            const title = document.createElement('h3');
            title.textContent = this.tasks.length ? t('ui.text.noTasksMatchThisView') : t('ui.text.aClearDeskNice');
            const copy = document.createElement('p');
            copy.textContent = this.tasks.length ? t('ui.text.tryAnotherViewGroupingOrSearch') : t('ui.text.typeTheNextUsefulActionAboveYouCanAddProjectOrClientAssociationsNowOrAnytimeLater');
            empty.append(mark, title, copy);
            list.append(empty);
        }
    }

    createTaskItem(task) {
        const element = document.createElement('task-item');
        element.backgroundColor = this.todayTaskColors.get(task.id) || '';
        element.agentCatalog = this.agents;
        element.editorTab = this.taskEditorTabs.get(task.id) ?? null;
        element.compactTab = this.taskCompactTabs.has(task.id) ? this.taskCompactTabs.get(task.id) : 'task';
        element.planCatalog = this.plans;
        element.associationCatalog = this.associationCatalogFor(task.id);
        element.priorityLimit = this.priorityLimitFor(task.id);
        element.task = task;
        element.toggleAttribute('clock-active', this.isMainFocused());
        return element;
    }

    renderTodaySchedule() {
        const controls = this.querySelector('.today-sort');
        const tasks = this.sortedTasks(this.tasks.filter(task => task.today), controls.sortKey, controls.sortDir);
        const timeline = this.querySelector('today-time');
        timeline.preserveOrder = true;
        timeline.tasks = tasks;
        return tasks;
    }

    renderTodayTasks() {
        const tasks = this.renderTodaySchedule();
        this.querySelectorAll('.today-count').forEach(el => {
            el.textContent = `${tasks.length} ${uiLabel(tasks.length === 1 ? 'task' : 'tasks')}`;
        });
        for (const list of this.querySelectorAll('.today-task-list')) {
            list.replaceChildren();
            tasks.forEach(task => list.append(this.createTaskItem(task)));
            if (!tasks.length) {
                const empty = document.createElement('div');
                empty.className = 'empty-state';
                const title = document.createElement('h3');
                title.textContent = t('ui.text.planYourDay');
                const copy = document.createElement('p');
                copy.textContent = t('ui.text.checkTodayOnATaskToAddItHere');
                empty.append(title, copy);
                list.append(empty);
            }
        }
    }

    renderCounts() {
        this.querySelector('[data-workspace-count="times"]').textContent = this.tasks.filter(task => task.today).length;
        for (const kind of ['tasks', 'plans', 'goals', 'wants']) this.querySelector(`[data-workspace-count="${kind}"]`).textContent = this[kind].length;
        this.querySelector('[data-count="active"]').textContent = this.tasks.filter(isActiveTask).length;
        this.querySelector('[data-count="all"]').textContent = this.tasks.length;
        this.querySelector('[data-count="open"]').textContent = this.tasks.filter((task) => task.status === 'open' && !task.tabled).length;
        this.querySelector('[data-count="tabled"]').textContent = this.tasks.filter((task) => task.tabled).length;
        this.querySelector('[data-count="done"]').textContent = this.tasks.filter((task) => task.status === 'done').length;
    }

    renderStats(now = Date.now()) {
        const { key: dayKey, start: todayStart } = currentDay(now);
        if (this.todayStatsCache.dayKey !== dayKey || this.todayStatsCache.version !== durationCache.version) {
            const completed = { human: 0, agent: 0 };
            for (const task of this.tasks) {
                const taskDurations = completedDurationsTodayForTask(task, now);
                for (const actor of TIMER_ACTORS) completed[actor] += taskDurations[actor];
            }
            this.todayStatsCache = { dayKey, version: durationCache.version, ...completed };
        }
        const todaySeconds = {
            human: this.todayStatsCache.human,
            agent: this.todayStatsCache.agent
        };
        for (const task of this.tasks) for (const actor of TIMER_ACTORS) {
            const activeTimer = task.activeTimers?.[actor];
            if (!activeTimer) continue;
            const startedAt = Date.parse(activeTimer);
            if (!Number.isNaN(startedAt)) {
                todaySeconds[actor] += Math.max(0, now - Math.max(startedAt, todayStart)) / 1000;
            }
        }
        setText(this.querySelector('[data-stat="human-today"]'), formatDuration(todaySeconds.human, true));
        setText(this.querySelector('[data-stat="agent-today"]'), formatDuration(todaySeconds.agent, true));
        setText(this.querySelector('[data-stat="open"]'), String(this.tasks.filter((task) => task.status === 'open' && !task.tabled).length));
    }

    associationCatalogFor(taskId) {
        const catalog = Object.create(null);
        for (const task of [...this.tasks, ...this.plans, ...this.goals, ...this.wants]) for (const association of task.associations) {
            if (!catalog[association.type]) catalog[association.type] = new Set();
            catalog[association.type].add(association.value);
        }
        catalog['dependent-task'] = new Set(this.tasks.filter((task) => task.id !== taskId).map((task) => task.text));
        return Object.fromEntries(Object.entries(catalog).map(([type, values]) => [type, [...values].sort((a, b) => a.localeCompare(b))]));
    }

    renderAssociations() {
        const container = this.querySelector('.association-nav');
        const pills = this.querySelector('.association-filter-pills');
        pills.replaceChildren();
        pills.hidden = !this.associationFilter;
        if (this.associationFilter) {
            const pill = document.createElement('button');
            pill.type = 'button';
            pill.className = 'association-filter-pill';
            const label = `${this.associationFilter.type}: ${this.associationFilter.type === 'file' ? fileAssociationName(this.associationFilter) : this.associationFilter.value}`;
            pill.setAttribute('aria-label', `${t('ui.text.clearGrouping')}: ${label}`);
            const text = document.createElement('span');
            text.textContent = label;
            const close = document.createElement('span');
            close.setAttribute('aria-hidden', 'true');
            close.textContent = '×';
            pill.append(text, close);
            pill.addEventListener('click', () => this.setAssociationFilter(null));
            pills.append(pill);
        }
        const grouped = new Map();
        const records = this.mainView === 'tasks' ? this.tasks
            : this.mainView === 'times' ? this.tasks.filter(task => task.today)
            : this.listPlanning(this.mainView);
        for (const task of records) {
            for (const item of task.effectiveAssociations || task.associations) {
                if (!grouped.has(item.type)) grouped.set(item.type, new Map());
                const values = grouped.get(item.type);
                values.set(item.value, (values.get(item.value) || 0) + 1);
            }
        }
        container.replaceChildren();
        if (!grouped.size) {
            const empty = document.createElement('p');
            empty.className = 'no-associations';
            empty.textContent = t('ui.text.projectsClientsWorkAreasAndAnyCustomPropertyWillAppearHere');
            container.append(empty);
            return;
        }
        for (const [type, values] of [...grouped.entries()].sort(([a], [b]) => a.localeCompare(b))) {
            const details = document.createElement('details');
            details.className = 'association-group';
            details.dataset.type = type;

            // Auto-expand if active filter belongs to this type
            if (this.associationFilter?.type === type) {
                this.collapsedAssociationTypes.delete(type);
                details.open = true;
            } else {
                details.open = !this.collapsedAssociationTypes.has(type);
            }

            details.addEventListener('toggle', () => {
                if (details.open) {
                    this.collapsedAssociationTypes.delete(type);
                } else {
                    this.collapsedAssociationTypes.add(type);
                }
            });

            const summary = document.createElement('summary');
            summary.className = 'association-summary';
            summary.setAttribute('role', 'button');
            summary.setAttribute('aria-label', t('ui.text.toggleValue0Associations', { value0: type }));

            const left = document.createElement('div');
            left.className = 'association-summary-left';

            const caret = document.createElement('span');
            caret.className = 'association-caret';
            caret.setAttribute('aria-hidden', 'true');
            caret.textContent = '▶';

            const color = document.createElement('span');
            color.className = 'association-color';
            color.style.setProperty('--association-color', colorFor(type));

            const label = document.createElement('span');
            label.className = 'association-type-label';
            label.textContent = uiLabel(type);

            left.append(caret, color, label);

            const totalCount = [...values.values()].reduce((sum, count) => sum + count, 0);
            const totalBadge = document.createElement('span');
            totalBadge.className = 'nav-count';
            totalBadge.textContent = totalCount;
            totalBadge.title = t('ui.text.value0TaskValue1WithValue2', { value0: totalCount, value1: totalCount === 1 ? '' : t('ui.text.pluralSuffix'), value2: type });

            summary.append(left, totalBadge);
            details.append(summary);

            const children = document.createElement('div');
            children.className = 'association-tree-children';
            children.setAttribute('role', 'group');

            for (const [value, count] of [...values.entries()].sort((a, b) => b[1] - a[1])) {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'association-button';
                if (this.associationFilter?.type === type && this.associationFilter?.value === value) {
                    button.classList.add('active');
                }
                const name = document.createElement('span');
                name.className = 'association-button-label';
                const displayValue = type === 'file' ? fileAssociationName({ type, value }) : value;
                name.textContent = displayValue;
                name.title = displayValue;

                const number = document.createElement('span');
                number.className = 'nav-count';
                number.textContent = count;

                button.append(name, number);
                button.addEventListener('click', () => {
                    const isSame = this.associationFilter?.type === type && this.associationFilter?.value === value;
                    this.setAssociationFilter(isSame ? null : { type, value });
                    if (window.innerWidth <= 820) {
                        this.closeDrawers();
                    }
                });
                children.append(button);
            }
            details.append(children);
            container.append(details);
        }
    }

    renderPlansNav() {
        const nav = this.querySelector('#plans-nav');
        if (!nav) return;
        if (this.planFilter && !this.plans.some(plan => plan.id === this.planFilter)) this.planFilter = null;
        const badge = nav.querySelector('[data-plans-count]');
        if (badge) badge.textContent = this.plans.length;
        const list = nav.querySelector('.plans-list');
        list.replaceChildren();
        if (!this.plans.length) {
            const empty = document.createElement('p');
            empty.className = 'no-associations';
            empty.textContent = t('ui.text.addAPlanFromThePlansTabAndItWillShowUpHere');
            list.append(empty);
            return;
        }
        const sorted = [...this.plans].sort((a, b) => a.text.localeCompare(b.text));
        for (const plan of sorted) {
            const openCount = this.tasks.filter(task => task.planId === plan.id && task.status === 'open').length;
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'association-button';
            if (this.planFilter === plan.id) button.classList.add('active');
            button.title = t('ui.text.showTasksAttachedToValue0', { value0: plan.text });
            const name = document.createElement('span');
            name.className = 'association-button-label';
            name.textContent = plan.text;
            const number = document.createElement('span');
            number.className = 'nav-count';
            number.textContent = openCount;
            number.title = t('ui.text.value0OpenTaskValue1', { value0: openCount, value1: openCount === 1 ? '' : t('ui.text.pluralSuffix') });
            button.append(name, number);
            button.addEventListener('click', () => {
                const isSame = this.planFilter === plan.id;
                if (!isSame) this.setMainView('tasks');
                this.setPlanFilter(isSame ? null : plan.id);
                if (window.innerWidth <= 820) this.closeDrawers();
            });
            list.append(button);
        }
    }

    emitChange(action, record = null) {
        this.renderPlanning(null, action);
        const kind = action.startsWith('goal-') ? 'goal' : action.startsWith('plan-') ? 'plan' : action.startsWith('want-') ? 'want' : action.startsWith('agent-') ? 'agent' : 'task';
        document.dispatchEvent(new CustomEvent('taskimatic:change', { detail: { action, kind, record: record ? cloneValue(record) : null, task: kind === 'task' && record ? cloneValue(record) : null } }));
    }

    async _createTask(input) {
        await this.ready;
        const payload = typeof input === 'string' ? { text: input } : input;
        if (!payload || !cleanString(payload.text ?? payload.name, 1000)) throw new Error(t('error.messages.taskTextIsRequired'));
        const task = normalizeTask(payload);
        if (task.agentId && !this.agents.some(agent => agent.id === task.agentId)) throw new Error(t('error.messages.agentNotFoundValue0', { value0: task.agentId }));
        if (task.planId && !this.plans.some(plan => plan.id === task.planId)) throw new Error(t('error.messages.planNotFoundValue0', { value0: task.planId }));
        if (this.tasks.some(item => item.id === task.id)) throw new Error(t('error.messages.taskAlreadyExistsValue0', { value0: task.id }));
        task.updatedAt = nowISO();
        await this.repository.put(task);
        invalidateDurationCache(task.id);
        this.tasks.push(task);
        this.statusFilter = this.statusFilter === 'done' ? 'open' : this.statusFilter;
        this.querySelectorAll('.nav-button').forEach((button) => button.classList.toggle('active', button.dataset.status === this.statusFilter));
        this.renderAll();
        this.emitChange('created', task);
        return cloneValue(task);
    }

    priorityLimitFor(taskId) {
        return this.tasks.filter((task) => task.id !== taskId && task.status !== 'done').length + 1;
    }

    prioritizedTasks(tasks, { taskId = null, requestedPriority = null } = {}) {
        const task = taskId ? tasks.find(item => item.id === taskId) : null;
        if (taskId && !task) throw new Error(t('error.messages.taskNotFoundValue0', { value0: taskId }));
        const shouldInsert = task && task.status !== 'done' && requestedPriority !== null;
        const ranked = tasks.filter(item => item.status !== 'done' && item.id !== taskId)
            .sort((a, b) => (a.priority ?? Infinity) - (b.priority ?? Infinity)
                || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
        if (shouldInsert) ranked.splice(Math.min(requestedPriority, ranked.length + 1) - 1, 0, task);
        const byId = new Map(ranked.map((item, index) => [item.id, { ...item, priority: index + 1,
            updatedAt: item.id === taskId ? nowISO() : item.updatedAt }]));
        if (task && !shouldInsert) byId.set(task.id, { ...task, priority: null, updatedAt: nowISO() });
        return tasks.map(item => byId.get(item.id) || item);
    }

    async persistTaskRecords(records) {
        // Batches (completion + priorities, or switching human timers) are one storage commit.
        if (records.length === 1) await this.repository.put(records[0]);
        else if (records.length) await this.repository.putMany(records);
        const byId = new Map(records.map(record => [record.id, record]));
        this.tasks = this.tasks.map(item => byId.get(item.id) || item);
        records.forEach(record => invalidateDurationCache(record.id));
    }

    stopTaskTimers(task, actors = TIMER_ACTORS, endedAt = nowISO()) {
        for (const actor of actors) {
            const startedAt = task.activeTimers[actor];
            if (!startedAt) continue;
            const durationSeconds = Math.max(1, Math.round((Date.parse(endedAt) - Date.parse(startedAt)) / 1000));
            task.sessions.push({ id: uid('session'), actor, startedAt, endedAt, durationSeconds });
            task.activeTimers[actor] = null;
        }
        task.updatedAt = endedAt;
    }

    async _reprioritize(options = {}) {
        await this.persistTaskRecords(this.prioritizedTasks(this.tasks, options));
        return options.taskId ? cloneValue(this.tasks.find(item => item.id === options.taskId)) : null;
    }

    async _setTaskPriority(id, value) {
        const task = this.tasks.find((item) => item.id === id);
        if (!task) throw new Error(t('error.messages.taskNotFoundValue0', { value0: id }));
        if (task.status === 'done') return cloneValue(task);
        const requestedPriority = value === null || value === '' ? null : Number(value);
        if (requestedPriority !== null && (!Number.isInteger(requestedPriority) || requestedPriority < 1)) {
            throw new Error(t('error.messages.priorityMustBeAWholeNumberStartingAt1'));
        }

        const updated = await this._reprioritize({ taskId: id, requestedPriority });
        this.renderAll();
        this.emitChange('priority-changed', updated);
        return updated;
    }

    async _updateTask(id, patch = {}, options = {}) {
        const index = this.tasks.findIndex((task) => task.id === id);
        if (index < 0) throw new Error(t('error.messages.taskNotFoundValue0', { value0: id }));
        const current = this.tasks[index];
        const updated = cloneValue(current);
        if ('text' in patch) {
            const text = cleanString(patch.text, 1000);
            if (!text) throw new Error(t('error.messages.taskTextCannotBeEmpty'));
            updated.text = text;
        }
        if ('planId' in patch) {
            updated.planId = cleanString(patch.planId, 120) || null;
            if (updated.planId && !this.plans.some(plan => plan.id === updated.planId)) throw new Error(t('error.messages.planNotFoundValue0', { value0: updated.planId }));
        }
        if ('today' in patch) updated.today = patch.today === true;
        if ('agentId' in patch) {
            updated.agentId = cleanString(patch.agentId, 120) || null;
            if (updated.agentId && !this.agents.some(agent => agent.id === updated.agentId)) throw new Error(t('error.messages.agentNotFoundValue0', { value0: updated.agentId }));
        }
        if ('estimatedMinutes' in patch) {
            const estimate = patch.estimatedMinutes === null ? null : Number(patch.estimatedMinutes);
            if (estimate !== null && ![10, 30, 60, 90].includes(estimate)) {
                throw new Error(t('error.messages.estimatedMinutesMustBe10306090OrNull'));
            }
            updated.estimatedMinutes = estimate;
        }
        for (const key of ['agentContext', 'agentTools', 'agentCriteria', 'agentRun', 'agentWorkArea', 'agentMessages']) if (key in patch) updated[key] = normalizeTask({ ...updated, [key]: patch[key] })[key];
        if ('prompts' in patch) updated.prompts = String(patch.prompts ?? '').slice(0, 50000);
        if ('notes' in patch) updated.notes = cleanString(patch.notes, 10000);
        if ('status' in patch) {
            if (!['open', 'done'].includes(patch.status)) throw new Error(t('error.messages.statusMustBeOpenOrDone'));
            updated.status = patch.status;
            updated.completedAt = patch.status === 'done' ? (current.completedAt || nowISO()) : null;
            if (patch.status === 'done') updated.priority = null;
        }
        if ('tabled' in patch) {
            updated.tabled = Boolean(patch.tabled);
            updated.tabledAt = updated.tabled ? (current.tabledAt || nowISO()) : null;
        }
        if ('associations' in patch) updated.associations = normalizeAssociations(patch.associations);
        updated.updatedAt = nowISO();
        const stoppedActors = (patch.status === 'done' || patch.tabled === true)
            ? TIMER_ACTORS.filter(actor => updated.activeTimers[actor]) : [];
        if (stoppedActors.length) this.stopTaskTimers(updated, stoppedActors);
        const records = patch.status === 'done'
            ? this.prioritizedTasks(this.tasks.map(task => task.id === id ? updated : task)) : [updated];
        await this.persistTaskRecords(records);
        for (const actor of stoppedActors) this.emitChange(`${actor}-timer-stopped`, updated);
        if (stoppedActors.includes('human') && this.protectTaskId === id) this.closeProtectModal();
        if (options.contentOnly) {
            // Artifact/message updates must not replace an editor containing unsaved typing.
            this.querySelectorAll('task-item').forEach(item => { if (item.dataset.taskId === id) item._task = cloneValue(updated); });
        } else if (!options.quiet) this.renderAll();
        else {
            this.querySelectorAll('task-item').forEach(item => {
                if (item.dataset.taskId !== id) return;
                if (item === options.source) item._task = cloneValue(updated);
                else item.task = updated;
            });
            this.renderTodaySchedule();
            this.renderCounts();
            this.renderStats();
            this.renderAssociations();
            this.renderPlanning();
            this.querySelector('task-visualization').tasks = this.tasks;
            // Table and Tree hold no editors, so they can redraw with the saved values.
            if (this.tablePreferences.enabled) this.renderTasks();
        }
        this.emitChange('updated', updated);
        return cloneValue(updated);
    }

    async _deleteTask(id) {
        const task = this.tasks.find((item) => item.id === id);
        if (!task) throw new Error(t('error.messages.taskNotFoundValue0', { value0: id }));
        await this.repository.delete(id);
        this.tasks = this.tasks.filter((item) => item.id !== id);
        invalidateDurationCache(id);
        this.renderAll();
        this.toast(t('ui.text.taskDeleted'));
        this.emitChange('deleted', task);
        return { id, deleted: true };
    }

    async _startTimer(id, actor = 'human') {
        const current = this.tasks.find(item => item.id === id);
        if (!current) throw new Error(t('error.messages.taskNotFoundValue0', { value0: id }));
        if (!TIMER_ACTORS.includes(actor)) throw new Error(t('error.messages.timerActorMustBeHumanOrAgent'));
        if (current.status === 'done') throw new Error(t('error.messages.reopenTheTaskBeforeStartingItsTimer'));
        if (current.tabled) throw new Error(t('error.messages.untableTheTaskBeforeStartingATimer'));
        if (current.activeTimers[actor]) return cloneValue(current);
        const task = cloneValue(current);
        const endedAt = nowISO();
        const stopped = actor === 'human' ? this.tasks.filter(item => item.id !== id && item.activeTimers.human).map(item => cloneValue(item)) : [];
        stopped.forEach(item => this.stopTaskTimers(item, ['human'], endedAt));
        task.activeTimers[actor] = endedAt;
        task.updatedAt = endedAt;
        await this.persistTaskRecords([...stopped, task]);
        this.renderAll();
        stopped.forEach(item => this.emitChange('human-timer-stopped', item));
        this.emitChange(`${actor}-timer-started`, task);
        if (actor === 'human' && this.isProtectPlanEngaged()) this.openProtectModal(task);
        else if (stopped.some(item => item.id === this.protectTaskId)) this.closeProtectModal();
        return cloneValue(task);
    }

    async _stopTimer(id, actor = 'human', options = {}) {
        const current = this.tasks.find(item => item.id === id);
        if (!current) throw new Error(t('error.messages.taskNotFoundValue0', { value0: id }));
        if (!TIMER_ACTORS.includes(actor)) throw new Error(t('error.messages.timerActorMustBeHumanOrAgent'));
        if (!current.activeTimers[actor]) return cloneValue(current);
        const task = cloneValue(current);
        this.stopTaskTimers(task, [actor]);
        const durationSeconds = task.sessions[task.sessions.length - 1].durationSeconds;
        await this.persistTaskRecords([task]);
        this.renderAll();
        if (!options.silent) this.toast(t('ui.text.loggedValue0ForValue1', { value0: formatDuration(durationSeconds, true), value1: uiLabel(actor) }));
        this.emitChange(`${actor}-timer-stopped`, task);
        if (actor === 'human' && this.protectTaskId === id && !options.protectPause) this.closeProtectModal();
        return cloneValue(task);
    }

    async _updateSession(id, sessionId, patch = {}) {
        const task = cloneValue(this.tasks.find((item) => item.id === id));
        if (!task) throw new Error(t('error.messages.taskNotFoundValue0', { value0: id }));
        const session = task.sessions.find((item) => item.id === sessionId);
        if (!session) throw new Error(t('error.messages.sessionNotFoundValue0', { value0: sessionId }));
        const startedAt = Date.parse(patch.startedAt);
        const endedAt = Date.parse(patch.endedAt);
        if (Number.isNaN(startedAt) || Number.isNaN(endedAt)) throw new Error(t('error.messages.sessionTimesMustBeValidDates'));
        if (endedAt < startedAt) throw new Error(t('error.messages.sessionEndMustBeAtOrAfterItsStart'));
        session.startedAt = new Date(startedAt).toISOString();
        session.endedAt = new Date(endedAt).toISOString();
        session.durationSeconds = Math.max(0, Math.round((endedAt - startedAt) / 1000));
        task.updatedAt = nowISO();
        await this.persistTaskRecords([task]);
        this.renderAll();
        this.toast(t('ui.text.updatedTimeEntryValue0', { value0: formatDuration(session.durationSeconds, true) }));
        this.emitChange('updated', task);
        return cloneValue(task);
    }

    async _deleteSession(id, sessionId) {
        const task = cloneValue(this.tasks.find((item) => item.id === id));
        if (!task) throw new Error(t('error.messages.taskNotFoundValue0', { value0: id }));
        const idx = task.sessions.findIndex((item) => item.id === sessionId);
        if (idx === -1) throw new Error(t('error.messages.sessionNotFoundValue0', { value0: sessionId }));
        const [removed] = task.sessions.splice(idx, 1);
        task.updatedAt = nowISO();
        await this.persistTaskRecords([task]);
        this.renderAll();
        this.toast(t('ui.text.deletedTimeEntryValue0', { value0: formatDuration(removed.durationSeconds, true) }));
        this.emitChange('updated', task);
        return cloneValue(task);
    }

    async _addAssociation(id, association) {
        const task = this.tasks.find((item) => item.id === id);
        if (!task) throw new Error(t('error.messages.taskNotFoundValue0', { value0: id }));
        const associations = normalizeAssociations([...task.associations, association]);
        return this._updateTask(id, { associations });
    }

    async _removeAssociation(id, association) {
        const task = this.tasks.find((item) => item.id === id);
        if (!task) throw new Error(t('error.messages.taskNotFoundValue0', { value0: id }));
        const target = normalizeAssociations([association])[0];
        const associations = task.associations.filter((item) => !(item.type === target?.type && item.value.toLowerCase() === target.value.toLowerCase()));
        return this._updateTask(id, { associations });
    }

    async listTasks(query = {}) {
        let result = this.sortedTasks();
        if (query.status === 'open') result = result.filter((task) => task.status === 'open' && !task.tabled);
        else if (query.status === 'tabled') result = result.filter((task) => task.tabled);
        else if (query.status === 'done') result = result.filter((task) => task.status === 'done');
        if (query.agentId !== undefined) result = result.filter(task => task.agentId === query.agentId);
        if (query.planId !== undefined) result = result.filter(task => task.planId === query.planId);
        if (typeof query.today === 'boolean') result = result.filter(task => task.today === query.today);
        if (query.search) {
            const search = String(query.search).toLowerCase();
            result = result.filter((task) => `${task.text} ${task.notes} ${task.prompts} ${JSON.stringify(task.associations)}`.toLowerCase().includes(search));
        }
        if (query.association) {
            const [association] = normalizeAssociations([query.association]);
            if (association) result = result.filter((task) => task.associations.some((item) => item.type === association.type && item.value.toLowerCase() === association.value.toLowerCase()));
        }
        return cloneValue(result);
    }

    exportData() {
        return {
            format: 'taskimatic-data',
            version: APP_VERSION,
            exportedAt: nowISO(),
            schemaVersion: 4,
            settings: {
                language: window.i18n?.currentLang || 'en',
                fontScale: this.fontScale || 1.0
            },
            tasks: cloneValue(this.sortedTasks()),
            plans: cloneValue(this.plans),
            goals: cloneValue(this.goals),
            wants: cloneValue(this.wants),
            agents: cloneValue(this.agents)
        };
    }

    async requestDataTransfer(action) {
        try {
            await this.ready;
            if (action === 'import') return this.performDataTransfer(action);
            const dialog = this.querySelector('.data-transfer-dialog');
            if (dialog.open) return;
            this.dataTransferAction = action;
            dialog.querySelector('#data-transfer-title').textContent = t(action === 'import' ? 'ui.text.importData' : 'ui.text.exportData');
            dialog.querySelector('.include-associated-files').checked = false;
            // JSON remains usable in browsers without OPFS support.
            dialog.querySelector('.include-associated-files').disabled = !globalThis.navigator?.storage?.getDirectory;
            dialog.querySelector('.data-transfer-hint').textContent = t('ui.text.jsonDataFileHint');
            dialog.showModal();
        } catch (error) { this.toast(t('ui.text.dataTransferFailed', {action, error: error.message})); }
    }

    performDataTransfer(action, includeFiles) {
        if (action === 'import') {
            const input = this.querySelector('.import-input');
            input.accept = '.json,application/json,.zip,application/zip';
            input.click();
        } else {
            Promise.resolve(this.downloadData(includeFiles)).catch(error => this.toast(t('ui.text.dataTransferFailed', {action: 'export', error: error.message})));
        }
    }

    async downloadData(includeFiles = false) {
        const snapshot = this.exportData();
        const data = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
        const archive = includeFiles ? await createZip([
            { name: 'taskimatic-data.json', data },
            { name: 'taskimatic-files.zip', data: await fileRepo.exportZip() }
        ]) : data;
        downloadBlob(archive, `taskimatic-data-${new Date().toISOString().slice(0, 10)}.${includeFiles ? 'zip' : 'json'}`);
        this.querySelector('backup-tracker')?.recordBackup();
        this.toast(t('ui.text.workspaceDataExported'));
        return snapshot;
    }

    async readImportFile(file, timeoutMs = 30000) {
        let timer;
        try {
            // Cloud-backed files can leave browser reads pending indefinitely.
            // Finish reading before starting any changes to the workspace.
            const bytes = await Promise.race([
                file.arrayBuffer(),
                new Promise((resolve, reject) => {
                    timer = setTimeout(() => reject(new Error('The browser could not read the selected file. If it is stored in iCloud Drive or another cloud folder, download it fully in Finder or copy it to a local folder, then try importing again.')), timeoutMs);
                })
            ]);
            return new Blob([bytes]);
        } finally { clearTimeout(timer); }
    }

    async importDataFile(file) {
        file = await this.readImportFile(file);
        // Inspect the signature as file-picker filters are only a browser hint.
        const signature = new Uint8Array(await file.slice(0, 4).arrayBuffer());
        if (signature[0] !== 0x50 || signature[1] !== 0x4b) return this.importData(await file.text(), { strategy: 'merge' });
        const entries = await readZip(file);
        const data = entries.get('taskimatic-data.json');
        const files = entries.get('taskimatic-files.zip');
        if (!data || !files) throw new Error(t('ui.text.invalidDataZip'));
        const input = await data.text();
        return this.enqueueMutation(() => this._importData(input, { strategy: 'merge' }, files));
    }

    async _importData(input, options = {}, files = null) {
        let rawSettings = null;
        if (typeof input === 'string') {
            try { rawSettings = JSON.parse(input)?.settings; } catch {}
        } else if (input && typeof input === 'object') {
            rawSettings = input.settings;
        }

        const incoming = normalizeWorkspaceSnapshot(input, normalizeTask);
        const strategy = options.strategy || 'merge';
        if (!['merge', 'replace'].includes(strategy)) throw new Error(t('error.messages.importStrategyMustBeMergeOrReplace'));
        const snapshot = strategy === 'replace' ? incoming : Object.fromEntries(WORKSPACE_COLLECTIONS.map(kind => {
            const merged = new Map(this[kind].map(record => [record.id, record]));
            for (const record of incoming[kind]) merged.set(record.id, record);
            return [kind, [...merged.values()]];
        }));
        validateWorkspaceLinks(snapshot);
        // Validate workspace links first; FileRepo verifies every file before writing.
        // Restore bytes before settings can trigger a language-change navigation.
        if (files) await fileRepo.importZip(files);
        await this.repository.replaceWorkspace(snapshot);
        Object.assign(this, snapshot);
        invalidateDurationCache();

        if (rawSettings) {
            if (typeof rawSettings.fontScale === 'number') {
                this.setFontScale(rawSettings.fontScale);
            }
            if (typeof rawSettings.language === 'string' && window.i18n?.languages?.[rawSettings.language]) {
                const targetLang = rawSettings.language;
                window.i18n.setStoredLanguage?.(targetLang);
                if (targetLang !== window.i18n.currentLang) {
                    await window.i18n.setLanguage(targetLang);
                    if (typeof location !== 'undefined' && location.assign) {
                        const url = new URL(location.href);
                        url.searchParams.set('lang', window.i18n.currentLang);
                        location.assign(url.href);
                    }
                }
            }
        }

        this.renderAll();
        this.emitChange('imported');
        return { imported: incoming.tasks.length, total: this.tasks.length, plans: { imported: incoming.plans.length, total: this.plans.length }, goals: { imported: incoming.goals.length, total: this.goals.length }, wants: { imported: incoming.wants.length, total: this.wants.length }, agents: { imported: incoming.agents.length, total: this.agents.length } };
    }

    async downloadApp() {
        return downloadPortableApp(this);
    }

    toast(message) {
        const toast = document.createElement('div');
        toast.className = 'toast';
        toast.textContent = message;
        this.querySelector('.toast-region').append(toast);
        setTimeout(() => toast.remove(), 3200);
    }

    isProtectPlanEngaged() {
        return Boolean(this.lockInEnabled);
    }

    setProtectPlan(plan) {
        if (!['no', 'now', 'sprint', 'focus', 'flow'].includes(plan)) plan = 'no';
        this.protectPlan = plan;
        if (plan !== 'no') this.setLockInEnabled(true);
        try { localStorage.setItem('taskimatic-protect-plan', plan); } catch (e) {}
        this.updateProtectPlanButtons();
    }

    updateProtectPlanButtons() {
        const controls = [...this.querySelectorAll('lock-in-controls')];
        if (this.pipWindow && !this.pipWindow.closed) {
            controls.push(...this.pipWindow.document.querySelectorAll('lock-in-controls'));
        }
        controls.forEach(control => { control.plan = this.protectPlan; });
    }

    protectModals() {
        return [this.querySelector('#protect-modal'),
            this.pipWindow && !this.pipWindow.closed ? this.pipWindow.document.querySelector('#protect-modal') : null
        ].filter(Boolean);
    }

    bindProtectModal(modal) {
        if (!modal) return;
        modal.querySelector('.protect-btn-pause')?.addEventListener('click', () => this.toggleProtectPause());
        modal.querySelector('.protect-btn-stop')?.addEventListener('click', () => this.stopProtectModal());
        modal.querySelector('.protect-new-task')?.addEventListener('submit', async (event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const input = form.querySelector('input');
            const button = form.querySelector('button');
            const status = form.querySelector('[role="status"]');
            if (!input.value.trim()) return;
            button.disabled = true;
            try {
                await this.createTask({ text: input.value });
                for (const other of this.protectModals()) {
                    other.querySelector('#protect-new-task-text').value = '';
                    other.querySelector('.protect-new-task [role="status"]').textContent = t('ui.text.taskAdded');
                }
                input.focus();
            } catch (error) { status.textContent = error.message; }
            finally { button.disabled = false; }
        });
        modal.querySelector('.protect-notes-form')?.addEventListener('submit', async (event) => {
            event.preventDefault();
            if (!this.protectTaskId) return;
            const form = event.currentTarget;
            const button = form.querySelector('button');
            const status = form.querySelector('[role="status"]');
            button.disabled = true;
            try {
                await this.updateTask(this.protectTaskId, { notes: form.querySelector('textarea').value });
                for (const other of this.protectModals()) {
                    other.querySelector('.protect-notes-form [role="status"]').textContent = t('ui.text.notesSaved');
                }
            } catch (error) { status.textContent = error.message; }
            finally { button.disabled = false; }
        });
        modal.querySelectorAll('input, textarea').forEach(field => {
            field.addEventListener('input', () => {
                for (const other of this.protectModals()) {
                    if (other !== modal) other.querySelector(`#${field.id}`).value = field.value;
                    if (field.id === 'protect-task-notes') {
                        other.querySelector('.protect-notes-form [role="status"]').textContent = t('ui.text.unsavedChanges');
                    }
                }
            });
        });
    }

    syncPipProtectModal() {
        if (!this.pipWindow || this.pipWindow.closed) return;
        const source = this.querySelector('#protect-modal');
        if (!source) return;
        const pipDocument = this.pipWindow.document;
        let modal = pipDocument.querySelector('#protect-modal');
        if (!modal) {
            modal = source.cloneNode(true);
            pipDocument.body.append(modal);
            this.bindProtectModal(modal);
        }
        source.querySelectorAll('input, textarea').forEach(field => {
            modal.querySelector(`#${field.id}`).value = field.value;
        });
        modal.querySelector('.protect-modal-task').textContent = source.querySelector('.protect-modal-task').textContent;
        modal.querySelector('.protect-modal-plan-label').textContent = source.querySelector('.protect-modal-plan-label').textContent;
        source.querySelectorAll('.protect-form-status').forEach((status, index) => {
            modal.querySelectorAll('.protect-form-status')[index].textContent = status.textContent;
        });
        const isOpen = source.classList.contains('is-open');
        modal.classList.toggle('is-open', isOpen);
        modal.inert = !isOpen;
        modal.setAttribute('aria-hidden', String(!isOpen));
        if (isOpen) modal.focus();
        this.updateProtectModalDisplay();
    }

    openProtectModal(task) {
        if (!task) return;
        const modal = this.querySelector('#protect-modal');
        if (this.protectTaskId === task.id && modal?.classList.contains('is-open')) {
            return;
        }
        const durations = {
            now: 8 * 60,
            sprint: 22 * 60,
            focus: 44 * 60,
            flow: 88 * 60
        };
        const labels = {
            now: t('ui.text.now8min'),
            sprint: t('ui.text.sprint22min'),
            focus: t('ui.text.focus44min'),
            flow: t('ui.text.flow88min')
        };
        this.protectTaskId = task.id;
        // A today-panel plan (Now/Sprint/Focus/Flow) overrides the task's estimated time.
        this.protectTargetSeconds = durations[this.protectPlan] || (task.estimatedMinutes ? task.estimatedMinutes * 60 : 22 * 60);
        this.protectAccumulatedSeconds = 0;
        this.protectSessionStartedAt = Date.now();
        this.protectIsPaused = false;

        if (!modal) return;
        const taskTitle = modal.querySelector('.protect-modal-task');
        if (taskTitle) taskTitle.textContent = task.text;
        const notes = modal.querySelector('#protect-task-notes');
        if (notes) notes.value = task.notes || '';
        modal.querySelectorAll?.('.protect-form-status').forEach(status => { status.textContent = ''; });
        const planLabel = modal.querySelector('.protect-modal-plan-label');
        if (planLabel) planLabel.textContent = labels[this.protectPlan] || (task.estimatedMinutes ? t('ui.text.estimateValue0Min', { value0: task.estimatedMinutes }) : t('ui.text.lockIn2'));
        const pauseBtn = modal.querySelector('.protect-btn-pause');
        if (pauseBtn) pauseBtn.textContent = t('ui.text.pause');
        const center = modal.querySelector('.protect-modal-center');
        if (center) center.classList.remove('is-paused');

        modal.classList.add('is-open');
        modal.removeAttribute('aria-hidden');
        modal.inert = false;
        modal.focus();
        this.syncPipProtectModal();

        this.updateProtectModalDisplay();

        if (this.protectTimerInterval) clearInterval(this.protectTimerInterval);
        this.protectTimerInterval = setInterval(() => this.updateProtectModalDisplay(), 200);
    }

    updateProtectModalDisplay() {
        const modal = this.querySelector('#protect-modal');
        if (!modal || !modal.classList.contains('is-open')) return;

        let elapsed = this.protectAccumulatedSeconds;
        if (!this.protectIsPaused && this.protectSessionStartedAt) {
            elapsed += (Date.now() - this.protectSessionStartedAt) / 1000;
        }

        const remaining = Math.max(0, this.protectTargetSeconds - elapsed);
        for (const modal of this.protectModals()) {
            const timeElem = modal.querySelector('.protect-modal-time');
            if (timeElem) timeElem.textContent = formatProtectTime(remaining);

            const circumference = 816.814;
            const fraction = Math.min(1, Math.max(0, elapsed / this.protectTargetSeconds));
            const offset = circumference * (1 - fraction);
            const arc = modal.querySelector('.protect-donut-arc');
            if (arc) arc.style.strokeDashoffset = String(offset);

            modal.querySelector('.protect-btn-pause').textContent = this.protectIsPaused ? t('ui.text.resume') : t('ui.text.pause');
            modal.querySelector('.protect-modal-center').classList.toggle('is-paused', this.protectIsPaused);
            if (remaining === 0) {
                const planLabel = modal.querySelector('.protect-modal-plan-label');
                if (planLabel) planLabel.textContent = t('ui.text.goalReached');
            }
        }
    }

    async toggleProtectPause() {
        if (!this.protectTaskId) return;
        const modal = this.querySelector('#protect-modal');
        const pauseBtn = modal?.querySelector('.protect-btn-pause');
        const center = modal?.querySelector('.protect-modal-center');

        if (this.protectIsPaused) {
            this.protectIsPaused = false;
            this.protectSessionStartedAt = Date.now();
            if (pauseBtn) pauseBtn.textContent = t('ui.text.pause');
            if (center) center.classList.remove('is-paused');
            await this.startTimer(this.protectTaskId, 'human');
        } else {
            this.protectIsPaused = true;
            const now = Date.now();
            if (this.protectSessionStartedAt) {
                this.protectAccumulatedSeconds += (now - this.protectSessionStartedAt) / 1000;
                this.protectSessionStartedAt = null;
            }
            if (pauseBtn) pauseBtn.textContent = t('ui.text.resume');
            if (center) center.classList.add('is-paused');
            await this.stopTimer(this.protectTaskId, 'human', { silent: true, protectPause: true });
        }
        this.updateProtectModalDisplay();
    }

    async stopProtectModal() {
        const taskId = this.protectTaskId;
        this.closeProtectModal();
        if (taskId) {
            const task = this.tasks.find(t => t.id === taskId);
            if (task?.activeTimers?.human) {
                await this.stopTimer(taskId, 'human');
            }
        }
    }

    closeProtectModal() {
        if (this.protectTimerInterval) {
            clearInterval(this.protectTimerInterval);
            this.protectTimerInterval = null;
        }
        this.protectTaskId = null;
        this.protectIsPaused = false;
        this.protectAccumulatedSeconds = 0;
        this.protectSessionStartedAt = null;

        for (const modal of this.protectModals()) {
            modal.classList.remove('is-open');
            modal.setAttribute('aria-hidden', 'true');
            modal.inert = true;
            const center = modal.querySelector('.protect-modal-center');
            if (center) center.classList.remove('is-paused');
        }
    }
}

export { TaskWorkspace };
