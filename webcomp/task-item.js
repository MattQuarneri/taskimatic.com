import { openTaskAgentPanel } from './task-agent-panels.js';
import { openAgentToolbench } from './agent-toolbench.js';
import './task-sync-controls.js';
import { isSyncing } from '../js/task-sync.js';
import { createFilePill, installFileAssociationEditor } from '../js/file-associations.js';
import { COMMON_PROPERTIES, TIMER_ACTORS, cloneValue, canonicalType, setText, extractTaskLinks, currentDay, durationForTask, durationTodayForTask, formatAge, formatDuration, colorFor } from '../js/task-model.js';
class TaskItem extends HTMLElement {
    constructor() {
        super();
        this.attachShadow({ mode: 'open' });
        this._task = null;
        this._saveTimer = null;
        this._notesSaveTimer = null;
        this._promptsSaveTimer = null;
        this._agentSaveTimer = null;
        this._editorTab = null;
        this._lastEditorTab = 'notes';
        this._compactTab = 'task';
        this._lastCompactTab = 'task';
        this._compactMedia = window.matchMedia('(max-width: 900px)');
        this._onCompactChange = () => this.updateCompactLayout();
        this._agents = [];
        this._confirmTimer = null;
        this._associationCatalog = {};
        this._plans = [];
        this._clockDayKey = '';
        this._clockMinute = -1;
        this._expanded = false;
        this._shrinkTimer = null;
        this._onOutsidePointer = event => {
            if (this._expanded && !event.composedPath().includes(this)) this.setExpanded(false);
        };
    }

    connectedCallback() {
        this._compactMedia.addEventListener('change', this._onCompactChange);
        this.updateCompactLayout();
        document.addEventListener('pointerdown', this._onOutsidePointer);
        this._onSync = () => this.updateSyncIcon();
        document.addEventListener('taskimatic:sync', this._onSync);
    }

    updateSyncIcon() {
        const icon = this.shadowRoot.querySelector('.sync-icon');
        if (icon) icon.hidden = !this._task || !isSyncing(this._task);
    }

    installExpansionHandlers() {
        const card = this.shadowRoot.querySelector('.card');
        card.addEventListener('pointerdown', event => {
            if (!this._expanded) {
                // The first tap reveals controls without opening the phone keyboard.
                event.preventDefault();
                this.setExpanded(true);
            }
        });
        card.addEventListener('click', () => this.setExpanded(true));
        card.addEventListener('focusin', () => this.setExpanded(true));
        card.addEventListener('focusout', () => this.scheduleShrink());
    }

    setExpanded(expanded) {
        clearTimeout(this._shrinkTimer);
        expanded = Boolean(expanded || this._task?.activeTimers?.human || this._task?.activeTimers?.agent);
        const changed = this._expanded !== expanded;
        this._expanded = expanded;
        this.shadowRoot.querySelector('.card')?.classList.toggle('shrunk', !expanded);
        const text = this.shadowRoot.querySelector('.text');
        if (text) {
            text.readOnly = !expanded;
            this.resizeText(text);
        }
        if (changed) this.emit('task-expansion-change', { expanded });
    }

    scheduleShrink() {
        clearTimeout(this._shrinkTimer);
        this._shrinkTimer = setTimeout(() => {
            if (!this.shadowRoot.activeElement) this.setExpanded(false);
        }, 180);
    }

    // Calendar hosts can force the narrow editor even on a wide screen.
    set calendarMode(value) {
        this._calendarMode = Boolean(value);
        this.toggleAttribute('calendar-mode', this._calendarMode);
        this.updateCompactLayout();
    }
    get calendarMode() { return Boolean(this._calendarMode); }

    set compactTab(value) {
        this._compactTab = value === null ? null : ['task', 'notes', 'prompts', 'associations', 'time', 'sync'].includes(value) ? value : 'task';
        if (this._compactTab) this._lastCompactTab = this._compactTab;
        this.updateCompactTabs();
    }

    selectCompactTab(tab, toggle = false) {
        this.compactTab = toggle && this._compactTab === tab ? null : tab;
        this.emit('task-compact-tab-change', { tab: this._compactTab });
    }

    updateCompactTabs() {
        const collapsed = this._compactTab === null;
        this.shadowRoot.querySelector('.card')?.classList.toggle('compact-collapsed', collapsed);
        this.shadowRoot.querySelectorAll('[data-compact-tab]').forEach(tab => {
            const active = tab.dataset.compactTab === this._compactTab;
            tab.setAttribute('aria-selected', String(active));
            tab.setAttribute('aria-expanded', String(active));
            tab.tabIndex = tab.dataset.compactTab === (this._compactTab || this._lastCompactTab) ? 0 : -1;
        });
        this.shadowRoot.querySelectorAll('[data-compact-panel]').forEach(panel => {
            panel.hidden = panel.dataset.compactPanel !== this._compactTab;
        });
    }

    updateCompactLayout() {
        const shell = this.shadowRoot.querySelector('.compact-shell');
        if (!shell) return;
        const compact = this._calendarMode || this._compactMedia.matches;
        if (compact === this._compactLayoutActive) return;
        this._compactLayoutActive = compact;
        this.shadowRoot.querySelector('.card').classList.toggle('compact', compact);
        shell.hidden = !compact;
        if (compact) {
            this._compactMoves = [];
            const move = (selector, target) => {
                const node = this.shadowRoot.querySelector(selector);
                const marker = document.createComment('desktop position');
                node.before(marker);
                this._compactMoves.push({ node, marker });
                shell.querySelector(target).append(node);
            };
            move('.today-check-control', '.compact-action');
            move('.complete-check-control', '.compact-action');
            move('.timer.agent', '.compact-action');
            move('.timer.human', '.compact-action');
            move('.text', '.compact-text');
            move('.priority-control', '[data-compact-panel="task"]');
            move('.estimated-time', '[data-compact-panel="task"]');
            move('.agent-picker', '[data-compact-panel="task"]');
            move('.agent-form', '[data-compact-panel="task"]');
            move('.notes', '[data-compact-panel="notes"]');
            move('.agent-settings', '[data-compact-panel="prompts"]');
            move('.plan-control', '[data-compact-panel="associations"]');
            move('.meta-row', '[data-compact-panel="associations"]');
            move('.group-editor', '[data-compact-panel="associations"]');
            move('.time-totals', '[data-compact-panel="time"]');
            move('session-times', '[data-compact-panel="time"]');
            move('task-sync-controls', '[data-compact-panel="sync"]');
        } else {
            for (const { node, marker } of this._compactMoves || []) marker.replaceWith(node);
        }
        this.resizeText(this.shadowRoot.querySelector('.text'));
    }

    set agentCatalog(value) { this._agents = value || []; }

    set editorTab(value) {
        this._editorTab = ['notes', 'prompts', 'associations', 'time', 'sync'].includes(value) ? value : null;
        if (this._editorTab) this._lastEditorTab = this._editorTab;
        this.updateEditorTabs();
    }

    selectEditorTab(tab, toggle = false) {
        this.editorTab = toggle && this._editorTab === tab ? null : tab;
        this.emit('task-editor-tab-change', { tab: this._editorTab });
    }

    updateEditorTabs() {
        this.shadowRoot.querySelectorAll('[data-editor-tab]').forEach(tab => {
            const active = tab.dataset.editorTab === this._editorTab;
            tab.setAttribute('aria-selected', String(active));
            tab.setAttribute('aria-expanded', String(active));
            tab.tabIndex = tab.dataset.editorTab === (this._editorTab || this._lastEditorTab) ? 0 : -1;
        });
        this.shadowRoot.querySelectorAll('[data-editor-panel]').forEach(panel => { panel.hidden = panel.dataset.editorPanel !== this._editorTab; });
    }

    set planCatalog(value) { this._plans = value || []; }

    set associationCatalog(value) { this._associationCatalog = cloneValue(value || {}); }

    set priorityLimit(value) { this._priorityLimit = Math.max(1, Number(value) || 1); }

    set backgroundColor(value) {
        this._backgroundColor = value || '';
        if (this._backgroundColor) this.style.setProperty('--task-background', this._backgroundColor);
        else this.style.removeProperty('--task-background');
    }

    get backgroundColor() { return this._backgroundColor || ''; }

    set task(value) {
        this._task = cloneValue(value);
        this.setAttribute('task-id', value.id);
        this.setAttribute('status', value.status);
        this.dataset.taskId = value.id;
        this.dataset.taskStatus = value.status;
        this.dataset.taskText = value.text;
        this.dataset.humanSeconds = String(Math.round(durationForTask(value, 'human')));
        this.dataset.agentSeconds = String(Math.round(durationForTask(value, 'agent')));
        this.dataset.associations = JSON.stringify(value.associations);
        this.dataset.running = String(TIMER_ACTORS.some((actor) => value.activeTimers?.[actor]));
        this.render();
    }

    get task() { return cloneValue(this._task); }

    disconnectedCallback() {
        this._compactMedia.removeEventListener('change', this._onCompactChange);
        document.removeEventListener('pointerdown', this._onOutsidePointer);
        document.removeEventListener('taskimatic:sync', this._onSync);
        clearTimeout(this._shrinkTimer);
        clearTimeout(this._saveTimer);
        clearTimeout(this._notesSaveTimer);
        clearTimeout(this._promptsSaveTimer);
        clearTimeout(this._agentSaveTimer);
        this._offAgentTools?.();
        clearTimeout(this._confirmTimer);
    }

    emit(name, detail = {}) {
        this.dispatchEvent(new CustomEvent(name, {
            bubbles: true,
            composed: true,
            detail: { id: this._task.id, ...detail }
        }));
    }

    render() {
        if (!this._task) return;
        const done = this._task.status === 'done';
        const tabled = this._task.tabled;
        const runningHuman = Boolean(this._task.activeTimers.human);
        const runningAgent = Boolean(this._task.activeTimers.agent);
        const running = runningHuman || runningAgent;
        const deleteControl = `<button class="delete" type="button" aria-label="${escapeHTML(t('ui.text.deleteTask'))}">${escapeHTML(t('ui.text.delete'))}</button>`;

        this.shadowRoot.innerHTML = `
            <style>
                :host { --local-accent: var(--accent, #e65135); }
                :host([calendar-mode]) { display: block; width: 100%; min-width: 0; }
                :host([calendar-mode]) .card { box-shadow: none; border-radius: 4px; }
                :host([calendar-mode]) .card:hover { transform: none; }
                * { box-sizing: border-box; }
                button, input, textarea { font: inherit; color: inherit; }
                button { cursor: pointer; }
                .card {
                    position: relative;
                    padding: 8px 8px 6px;
                    border: 1px solid var(--ink, #18242b);
                    border-radius: 12px;
                    background: var(--task-background, var(--panel, #fffdf7));
                    box-shadow: 3px 3px 0 rgba(24,36,43,.1);
                    transition: transform 140ms ease, box-shadow 140ms ease;
                }
                .card:hover { transform: translateY(-1px); box-shadow: 4px 5px 0 rgba(24,36,43,.11); }
                :host([attention]) .card { animation: chart-attention 1.6s ease; }
                .card.running { border-left: 5px solid var(--accent, #e65135); padding-left: 11px; }
                .card.done { opacity: .7; box-shadow: none; }
                .card.tabled { border-style: dashed; background: color-mix(in srgb, var(--panel, #fffdf7) 72%, #e8e1d2); }
                .main-row { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: start; gap: 11px; }
                .check {
                    width: max(23px, 1.4em);
                    height: max(23px, 1.4em);
                    min-width: 23px;
                    display: grid;
                    place-items: center;
                    margin-top: 3px;
                    border: 1px solid var(--ink, #18242b);
                    border-radius: 7px;
                    background: transparent;
                    box-shadow: none;
                    color: white;
                    font-size: var(--font-lg, 14px);
                    font-weight: 900;
                }
                .check.checked { background: var(--green, #28785c); }
                .check.today-check.checked { background: var(--blue, #315f91); }
                .check-control { display: grid; justify-items: center; gap: 4px; margin-bottom: 9px; color: var(--muted, #697177); font: 750 var(--font-xs, 10px)/1 ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: .04em; text-transform: uppercase; cursor: pointer; }
                .check-control input { appearance: none; cursor: pointer; margin: 3px 0 0; }
                .check-control input:checked { background: var(--blue, #315f91); }
                .check-control input:checked::after { content: '✓'; }
                .check-control .check { margin: 3px 0 0; }
                .check:focus-visible { outline: 3px solid rgba(49,95,145,.28); outline-offset: 2px; }
                .priority-control { display: grid; justify-items: center; gap: 3px; margin-top: 6px; color: var(--muted, #697177); font: 750 var(--font-xs, 10px)/1 ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: .04em; text-transform: uppercase; }
                .priority-input { width: max(38px, 2.4em); min-height: 25px; height: auto; border: 1px solid #bdb7aa; border-radius: 6px; background: var(--panel, #fffdf7); padding: 0 3px; color: var(--ink, #18242b); text-align: center; font: 800 var(--font-xs, 10px)/1 ui-monospace, SFMono-Regular, Menlo, monospace; }
                .priority-input:focus { outline: 2px solid rgba(49,95,145,.22); outline-offset: 1px; }
                .text {
                    display: block;
                    width: 100%;
                    min-height: 70px;
                    max-height: 150px;
                    resize: vertical;
                    overflow: auto;
                    border: 0;
                    padding: 2px 3px;
                    background: transparent;
                    color: var(--ink, #18242b);
                    font-size: var(--font-lg, 16px);
                    font-weight: 720;
                    line-height: 1.45;
                }
                .text:focus { outline: 2px solid rgba(49,95,145,.22); border-radius: 4px; }
                .done .text { text-decoration: line-through; color: var(--muted, #697177); }
                .timers { display: grid; gap: 5px; }
                .timer {
                    min-width: max(88px, 6em);
                    min-height: max(35px, 2.2em);
                    height: auto;
                    padding: 4px 10px;
                    border: 1px solid var(--ink, #18242b);
                    border-radius: 999px;
                    background: var(--ink, #18242b);
                    color: white;
                    box-shadow: 2px 2px 0 rgba(24,36,43,.16);
                    font: 750 var(--font-sm, 11px)/1 ui-monospace, SFMono-Regular, Menlo, monospace;
                }
                .human.timer.running { background: var(--green); }
                .timer.running { background: var(--accent, #e65135); }
                :host([clock-active]) .timer.running { animation: pulse 2s ease-in-out infinite; }
                .timer.agent { border-color: var(--blue, #315f91); background: var(--blue, #315f91); }
                .timer.agent.running { background: var(--green, #28785c); }
                .timer:disabled { cursor: not-allowed; opacity: .45; }
                @keyframes pulse { 50% { box-shadow: 0 0 0 4px rgba(230,81,53,.14); } }
                @keyframes chart-attention { 25%, 70% { box-shadow: 0 0 0 4px rgba(49,95,145,.28), 4px 5px 0 rgba(24,36,43,.11); } }
                .meta-row { display: flex; align-items: center; justify-content: space-between; gap: 5px; margin: 5px 0 0 5px; }
                .meta-left { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; min-width: 0; }
                .chips { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; min-width: 0; }
                .chip {
                    display: inline-flex;
                    align-items: center;
                    max-width: 210px;
                    min-height: max(25px, 1.8em);
                    height: auto;
                    border: 1px solid color-mix(in srgb, var(--chip-color) 55%, transparent);
                    border-radius: 999px;
                    background: color-mix(in srgb, var(--chip-color) 10%, transparent);
                    color: var(--chip-color);
                    font: 750 var(--font-xs, 10px)/1 ui-monospace, SFMono-Regular, Menlo, monospace;
                }
                .chip-label { overflow: hidden; padding: 0 5px 0 8px; text-overflow: ellipsis; white-space: nowrap; }
                .chip button { width: 22px; height: 23px; border: 0; background: transparent; color: inherit; opacity: .65; }
                .chip .file-pill { width: auto; height: auto; min-width: 0; padding: 4px 8px; opacity: 1; color: inherit; text-decoration: none; font: inherit; cursor: pointer; text-align: left; }
                .link-pills { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; min-width: 0; }
                .link-pill {
                    display: inline-flex;
                    align-items: center;
                    min-height: max(25px, 1.8em);
                    height: auto;
                    max-width: 210px;
                    border: 1px solid color-mix(in srgb, var(--blue, #315f91) 45%, transparent);
                    border-radius: 999px;
                    background: color-mix(in srgb, var(--blue, #315f91) 8%, transparent);
                    color: var(--blue, #315f91);
                    padding: 0 9px;
                    font: 750 var(--font-xs, 10px)/1 ui-monospace, SFMono-Regular, Menlo, monospace;
                    overflow: hidden;
                    text-overflow: ellipsis;
                    white-space: nowrap;
                    text-decoration: none;
                }
                .link-pill:hover { background: color-mix(in srgb, var(--blue, #315f91) 16%, transparent); }
                .add-group { min-height: max(25px, 1.8em); height: auto; border: 1px dashed #999488; border-radius: 999px; padding: 0 8px; background: transparent; color: var(--muted, #697177); font-size: var(--font-xs, 10px); font-weight: 750; }
                .time-total { color: var(--muted, #697177); font: 700 var(--font-xs, 10px)/1 ui-monospace, SFMono-Regular, Menlo, monospace; white-space: nowrap; }
                .time-totals { display: grid; justify-items: end; gap: 4px; }
                .file-source { display: flex; gap: 2px; grid-column: 1 / -1; }
                .file-source[hidden], .association-local-file[hidden] { display: none; }
                .file-source button { min-height: 28px; padding: 4px 12px; }
                .file-source button[aria-checked="true"] { background: var(--blue, #315f91); color: white; }
                .association-local-file { grid-column: 1 / -1; }
                .file-pill { color: inherit; text-decoration: none; cursor: pointer; }
                .group-editor { display: grid; grid-template-columns: 120px minmax(130px, 1fr) auto; gap: 5px; margin: 5px 0 0 5px; padding: 8px; border: 1px solid #d6d0c3; border-radius: 9px; background: #f5f0e5; }
                .group-editor input, .group-editor select { min-width: 0; min-height: 34px; height: auto; border: 1px solid #bdb7aa; border-radius: 7px; background: #fffdf7; padding: 4px 8px; font-size: var(--font-md, 12px); }
                .group-editor button { min-height: 34px; height: auto; border: 1px solid var(--ink, #18242b); border-radius: 7px; background: var(--ink, #18242b); color: white; padding: 4px 10px; font-size: var(--font-sm, 11px); font-weight: 800; }
                .association-property-row { display: contents; }
                .group-editor[data-file-association="true"] { grid-template-columns: minmax(0, 3fr) minmax(0, 1fr); }
                .group-editor[data-file-association="true"] > .association-property-row { display: flex; grid-area: 1 / 1; align-items: center; gap: 5px; min-width: 0; }
                .group-editor[data-file-association="true"] .association-property-select { flex: 0 1 120px; min-width: 0; }
                .group-editor[data-file-association="true"] .file-source { flex: 0 0 auto; min-width: 0; }
                .group-editor[data-file-association="true"] .file-source button { padding-inline: 4px; }
                .group-editor[data-file-association="true"] > .group-value,
                .group-editor[data-file-association="true"] > .association-local-file { grid-area: 2 / 1; width: 100%; }
                .group-editor[data-file-association="true"] > button[type="submit"] { grid-area: 2 / 2; min-width: 0; padding-inline: 2px; }
                .group-editor[data-file-association="true"] .group-type:not([hidden]) { flex: 1 1 0; min-width: 0; }
                .card > [data-editor-panel] { margin-top: 5px; }
                .plan-control { display: grid; gap: 5px; margin: 5px 0 0 5px; color: var(--muted, #697177); font-size: var(--font-xs, 10px); }
                .plan-row { display: flex; gap: 5px; }
                .plan-select { flex: 1; min-width: 0; max-width: 100%; min-height: 30px; height: auto; border: 1px solid var(--line, #cfc8b8); border-radius: 7px; background: var(--panel, #fffdf7); color: var(--ink, #18242b); font-size: var(--font-md, 12px); }
                .open-plan { min-height: 30px; height: auto; border: 1px solid var(--line, #cfc8b8); border-radius: 7px; background: var(--panel, #fffdf7); font-size: var(--font-xs, 10px); cursor: pointer; }
                .editor-toolbar { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; margin-top: 9px; }
                .editor-tabs { display: flex; flex-wrap: wrap; gap: 3px; }
                .estimated-time { display: flex; flex-wrap: wrap; align-items: center; gap: 3px; min-width: 0; padding-bottom: 3px; color: var(--muted, #697177); font-size: var(--font-xs, 10px); }
                .estimate-options { display: inline-flex; gap: 3px; }
                .estimate-option { position: relative; cursor: pointer; }
                .estimate-option input { position: absolute; opacity: 0; width: 1px; height: 1px; margin: 0; }
                .estimate-option span { display: block; padding: 3px 4px; border: 1px solid var(--line, #cfc8b8); border-radius: 4px; white-space: nowrap; font-weight: 750; }
                .estimate-option:hover span { border-color: var(--ink, #18242b); color: var(--ink, #18242b); }
                .estimate-option input:checked + span { background: var(--ink, #18242b); border-color: var(--ink, #18242b); color: white; }
                .estimate-option input:focus-visible + span { outline: 3px solid rgba(49,95,145,.28); outline-offset: 2px; }
                .editor-tabs button { min-height: max(24px, 1.8em); height: auto; padding: 3px 7px; border: 1px solid var(--line, #cfc8b8); border-bottom: 0; border-radius: 6px 6px 0 0; background: transparent; color: var(--muted, #697177); font-size: var(--font-xs, 10px); cursor: pointer; }
                .editor-tabs button[aria-selected="true"] { background: var(--ink, #18242b); color: white; border-color: var(--ink, #18242b); }
                button[role="tab"]:hover { background: var(--panel, #fffdf7); color: var(--ink, #18242b); }
                .agent-picker { display: grid; gap: 4px; min-width: 0; max-width: 160px; font-size: var(--font-xs, 10px); color: var(--muted, #697177); }
                .agent-select { width: 100%; min-width: 0; min-height: 31px; height: auto; border: 1px solid var(--line, #cfc8b8); border-radius: 7px; background: var(--panel, #fffdf7); color: var(--ink, #18242b); font-size: var(--font-md, 12px); }
                .agent-form { display: grid; gap: 4px; max-width: 160px; }
                .agent-form input { min-width: 0; width: 100%; min-height: 31px; height: auto; padding: 0 5px; border: 1px solid var(--line, #cfc8b8); border-radius: 7px; background: var(--panel, #fffdf7); font-size: var(--font-md, 12px); }
                .agent-form button { min-height: 27px; height: auto; border: 1px solid var(--line, #cfc8b8); border-radius: 7px; background: var(--paper, #f3efe4); font-size: var(--font-xs, 10px); cursor: pointer; }
                .agent-settings { display: grid; gap: 10px; padding: 10px; min-width: 0; }
                .agent-settings label { display: grid; gap: 4px; font-size: 12px; }
                .agent-settings textarea, .agent-settings select { width: 100%; box-sizing: border-box; min-height: 60px; background: var(--panel, #fffdf7); color: var(--ink, #18242b); border: 1px solid #cfc8b8; border-radius: 6px; padding: 7px; }
                .agent-result { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 220px; overflow: auto; margin: 0; }
                .agent-run-actions { display: flex; gap: 8px; flex-wrap: wrap; }
                .notes, .prompts { display: block; width: 100%; min-height: 48px; max-height: 180px; resize: vertical; border: 1px solid #d6d0c3; border-radius: 0 8px 8px 8px; background: rgba(245,240,229,.55); padding: 8px; color: var(--ink, #18242b); font-size: var(--font-lg, 14px); line-height: 1.45; }
                .footer { display: flex; align-items: end; justify-content: space-between; gap: 5px; margin: 5px 0 0 5px; }
                .age { color: var(--muted, #697177); font: 650 var(--font-xs, 10px)/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; }
                :host([table-detail]) .footer { margin-left: 0; flex-wrap: wrap; }
                .table-back { min-height: 30px; height: auto; padding: 0 8px; border: 1px solid var(--line, #cfc8b8); border-radius: 6px; background: var(--panel, #fffdf7); font-size: var(--font-md, 12px); }
                .tabled-control { display: inline-flex; align-items: center; gap: 5px; color: var(--muted, #697177); font-size: var(--font-xs, 10px); font-weight: 750; cursor: pointer; }
                .tabled-control input { width: 15px; height: 15px; accent-color: var(--yellow, #e8b949); }
                .actions { display: flex; align-items: center; justify-content: flex-end; gap: 10px; }
                .delete { min-height: 27px; height: auto; border: 0; background: transparent; color: var(--muted, #697177); font-size: var(--font-xs, 10px); }
                .done .delete { display: block; margin: 0 auto 9px; padding: 4px 8px; border: 1px solid currentColor; border-radius: 6px; color: var(--accent-dark, #b93621); font-weight: 750; }
                .delete.armed { color: var(--accent-dark, #b93621); font-weight: 850; }
                [hidden] { display: none !important; }
                .compact .main-row, .compact > [data-editor-panel] { display: none; }
                .compact.compact-collapsed > .footer { display: none; }
                .compact-action { display: flex; align-items: center; gap: 8px; padding-bottom: 6px; }
                .compact-action .check-control { display: flex; flex-direction: row-reverse; align-items: center; gap: 4px; margin: 0; letter-spacing: 0; text-transform: none; }
                .compact-action .check { margin: 0; }
                .compact-action .timer { flex: 1; min-width: 0; padding: 6px; font-size: var(--font-xs, 10px); overflow-wrap: anywhere; }
                .compact-text { margin: 10px 0; }
                .compact-tabs { display: flex; overflow-x: auto; border-bottom: 1px solid var(--line, #cfc8b8); }
                .compact-tabs button { flex: 1; min-height: 16px; padding: 6px; border: 0; border-radius: 6px 6px 0 0; background: transparent; color: var(--muted, #697177); font-size: var(--font-xs, 10px); white-space: nowrap; }
                .compact-tabs button[aria-selected="true"] { background: var(--ink, #18242b); color: white; }
                [data-compact-panel] { padding: 10px 0; min-width: 0; }
                [data-compact-panel="task"] { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
                .compact .priority-control { margin: 0; }
                .compact .plan-control, .compact .meta-row, .compact .group-editor, .compact .footer { margin-left: 0; }
                .compact .notes, .compact .prompts { border-radius: 8px; min-height: 100px; }
                .compact .footer { flex-wrap: wrap; align-items: center; }
                .compact .actions { margin-left: auto; }
                .compact.done .delete { margin: 0; }
                .card.shrunk { padding: 6px 8px; }
                .shrunk .main-row { display: block; }
                .shrunk .main-row > :first-child,
                .shrunk .timers,
                .shrunk .editor-toolbar,
                .shrunk > [data-editor-panel],
                .shrunk > .footer,
                .shrunk .compact-action,
                .shrunk .compact-tabs,
                .shrunk [data-compact-panel] { display: none; }
                .shrunk.compact .main-row { display: none; }
                .shrunk .compact-text { margin: 0; }
                .shrunk .text { min-height: 30px; resize: none; cursor: pointer; }
                @media (max-width: 520px) {
                    .main-row { grid-template-columns: auto minmax(0, 1fr); }
                    .timers { grid-column: 2; justify-self: stretch; min-width: 0; grid-template-columns: repeat(2, minmax(0, 1fr)); }
                    .timer { min-width: 0; padding-inline: 4px; overflow-wrap: anywhere; }
                    .agent-picker, .agent-form { grid-column: 2; max-width: none; }
                    .plan-control, .meta-row, .group-editor, .footer { margin-left: 5px; }
                    .notes, .prompts, .group-editor input, .plan-select, .agent-select, .agent-form input { font-size: max(calc(16px * var(--phone-font-scale, 1)), var(--font-base)); }
                    .notes-wrap { margin-left: 0; }
                .group-editor { grid-template-columns: repeat(2, minmax(0, 1fr)); }
                    .group-editor button { grid-column: 1 / -1; }
                }
                @media (prefers-reduced-motion: reduce) { :host([clock-active]) .timer.running { animation: none; } }
            </style>
            <link rel="stylesheet" href="./css/record-tabs.css">
            <article class="card ${running ? 'running' : ''} ${done ? 'done' : ''} ${tabled ? 'tabled' : ''}">
                <div class="compact-shell" hidden>
                    <div class="compact-text"></div>
                    <div class="compact-action"></div>
                    <div class="compact-tabs" role="tablist" aria-label="${escapeHTML(t('ui.text.taskTextFields'))}">
                        ${['task', 'notes', 'prompts', 'associations', 'time', 'sync'].map(tab => `<button type="button" role="tab" id="compact-${tab}-tab" data-compact-tab="${tab}" aria-controls="compact-${tab}-panel">${escapeHTML(tab === 'task' ? uiLabel('Task') : (tab === 'prompts' ? 'Agent' : tab === 'sync' ? 'Sync' : t(`ui.text.${tab}`)))}</button>`).join('')}
                    </div>
                    ${['task', 'notes', 'prompts', 'associations', 'time', 'sync'].map(tab => `<div id="compact-${tab}-panel" role="tabpanel" tabindex="0" data-compact-panel="${tab}" aria-labelledby="compact-${tab}-tab"></div>`).join('')}
                </div>
                <div class="main-row">
                    <div>
                        <label class="check-control today-check-control"><input class="check today-check" type="checkbox" ${this._task.today ? 'checked' : ''}><span>${escapeHTML(t('ui.text.today'))}</span></label>
                        <div class="check-control complete-check-control"><button class="check complete-check ${done ? 'checked' : ''}" type="button" aria-pressed="${done}" aria-label="${done ? t('ui.text.reopenTask') : t('ui.text.completeTask')}" aria-describedby="complete-label">${done ? '✓' : ''}</button><span id="complete-label">${escapeHTML(t('ui.text.complete'))}</span></div>
                        <label class="priority-control">${escapeHTML(t('ui.text.priority'))}<input class="priority-input" type="number" min="1" max="${this._priorityLimit || 1}" step="1" inputmode="numeric" ${done ? 'disabled' : ''} aria-label="${escapeHTML(t('ui.text.taskPriority1IsHighest'))}"></label>
                    </div>
                    <div>
                        <textarea id="task-text" class="text" rows="1" aria-label="${escapeHTML(t('ui.text.taskText'))}"></textarea>
                        <div class="editor-toolbar">
                            <div class="estimated-time" role="group" aria-label="${escapeHTML(t('ui.text.estimatedTimeNeeded'))}">
                                <span>${escapeHTML(t('ui.text.estimatedTimeNeeded'))}</span>
                                <span class="estimate-options">${[10, 30, 60, 90].map(minutes => `<label class="estimate-option"><input type="radio" name="estimatedMinutes" value="${minutes}" aria-label="${escapeHTML(t('ui.text.lessThanValue1Minutes', { value1: minutes }))}" ${this._task.estimatedMinutes === minutes ? 'checked' : ''}><span>${escapeHTML(t('ui.text.value3', { value3: minutes }))}</span></label>`).join('')}</span>
                            </div>
                            <div class="editor-tabs" role="tablist" aria-label="${escapeHTML(t('ui.text.taskTextFields'))}">
                                ${['notes', 'prompts', 'associations', 'time', 'sync'].map(tab => `<button id="task-${tab}-tab" type="button" role="tab" data-editor-tab="${tab}" aria-controls="task-${tab}-panel">${escapeHTML((tab === 'prompts' ? 'Agent' : tab === 'sync' ? 'Sync' : t(`ui.text.${tab}`)))}</button>`).join('')}
                            </div>
                        </div>
                    </div>
                    <div class="timers">
                        <button class="timer human ${runningHuman ? 'running' : ''}" data-actor="human" type="button" ${done || tabled ? 'disabled' : ''} aria-label="${runningHuman ? t('ui.text.stopHumanTimer') : t('ui.text.startHumanTimer')}"></button>
                        <button class="timer agent ${runningAgent ? 'running' : ''}" data-actor="agent" type="button" ${done || tabled ? 'disabled' : ''} aria-label="${runningAgent ? t('ui.text.stopAgentTimer') : t('ui.text.startAgentTimer')}"></button>
                        <label class="agent-picker">${escapeHTML(t('ui.text.namedAgent'))}<select class="agent-select" aria-label="${escapeHTML(t('ui.text.namedAgent'))}"></select></label>
                        <form class="agent-form" hidden><input class="agent-name" maxlength="120" placeholder="${escapeHTML(t('ui.text.agentName'))}" aria-label="${escapeHTML(t('ui.text.newAgentName'))}" required><button type="submit">${escapeHTML(t('ui.text.addAgent'))}</button><button class="agent-cancel" type="button">${escapeHTML(t('ui.text.cancel'))}</button></form>
                    </div>
                </div>
                <div id="task-notes-panel" role="tabpanel" tabindex="0" data-editor-panel="notes" aria-labelledby="task-notes-tab" hidden><textarea class="notes" rows="2" maxlength="10000" placeholder="${escapeHTML(t('ui.text.addNotes'))}" aria-label="${escapeHTML(t('ui.text.taskNotes'))}"></textarea></div>
                <div id="task-prompts-panel" role="tabpanel" tabindex="0" data-editor-panel="prompts" aria-labelledby="task-prompts-tab" hidden><div class="agent-settings">
                    <label>Prompt<textarea class="prompts" rows="5" maxlength="50000" placeholder="What should this agent do?"></textarea></label>
                    <label>Context<textarea class="agent-context" rows="4" maxlength="50000" placeholder="Background, project paths, relevant records and constraints"></textarea></label>
                    <label>Tools (select the tools this worker should receive)<select class="agent-tools" multiple size="7"></select></label>
                    <label>Completion criteria<textarea class="agent-criteria" rows="3" maxlength="10000" placeholder="What must be true, and how should the agent verify it?"></textarea></label>
                    <div class="agent-run-actions"><button class="agent-run" type="button" ${done || tabled ? 'disabled' : ''}>Run agent</button><button class="agent-stop" type="button">Stop agent</button><button class="agent-open-tools" type="button">Toolbench</button><button class="agent-work-area" type="button">Work Area</button><button class="agent-messaging" type="button">Messaging</button></div>
                    <p class="agent-run-status" role="status"></p><pre class="agent-result"></pre>
                </div></div>
                <div id="task-associations-panel" role="tabpanel" tabindex="0" data-editor-panel="associations" aria-labelledby="task-associations-tab" hidden>
                    <label class="plan-control">${escapeHTML(t('ui.text.planOptional'))}<span class="plan-row"><select class="plan-select" aria-label="${escapeHTML(t('ui.text.taskPlan'))}"></select><button class="open-plan" type="button" ${this._task.planId ? '' : 'hidden'}>${escapeHTML(t('ui.text.openPlan'))}</button></span></label>
                    <div class="meta-row">
                        <div class="meta-left"><div class="chips"></div><div class="link-pills" hidden></div></div>
                    </div>
                    <form class="group-editor" hidden>
                        <div class="association-property-row">
                        <select class="association-property-select" aria-label="Association property" required></select>
                        <input hidden class="group-type" list="property-types" maxlength="60" placeholder="${escapeHTML(t('ui.text.property'))}" aria-label="Custom association property">
                        <datalist id="property-types">${COMMON_PROPERTIES.map((type) => `<option value="${type}"></option>`).join('')}</datalist>
                        <div class="file-source" role="radiogroup" aria-label="File source" hidden>
                            <button type="button" role="radio" data-file-mode="link" aria-checked="true">Link</button>
                            <button type="button" role="radio" data-file-mode="local" aria-checked="false">Local</button>
                        </div>
                        </div>
                        <input class="association-local-file" type="file" aria-label="Local file" hidden>
                        <input class="group-value" list="association-values" maxlength="4096" placeholder="${escapeHTML(t('ui.text.chooseOrTypeANewValue'))}" aria-label="${escapeHTML(t('ui.text.associationValue'))}">
                        <datalist id="association-values"></datalist>
                        <button type="submit">${escapeHTML(t('ui.text.addAssociation'))}</button>
                    </form>

                </div>
                <div id="task-time-panel" role="tabpanel" tabindex="0" data-editor-panel="time" aria-labelledby="task-time-tab" hidden>
                    <div class="time-totals"><span class="time-total human-total"></span><span class="time-total agent-total"></span></div>
                    <session-times></session-times>
                </div>
                <div id="task-sync-panel" role="tabpanel" data-editor-panel="sync" aria-labelledby="task-sync-tab" hidden><task-sync-controls></task-sync-controls></div>
                <div class="footer">
                    ${this.hasAttribute('table-detail') ? `<button class="table-back" type="button" aria-label="${escapeHTML(t('ui.text.backToTaskTable'))}">${escapeHTML(t('ui.text.table'))}</button>` : ''}
                    <span class="age" title="${escapeHTML(t('ui.text.createdValue24', { value24: new Date(this._task.createdAt).toLocaleString() }))}"></span>
                    <div class="actions"><label class="tabled-control"><input class="tabled" type="checkbox" ${tabled ? 'checked' : ''}> ${escapeHTML(t('ui.text.tabled'))}</label>${deleteControl}</div>
                </div>
                <span class="sync-icon" title="Sync enabled" aria-label="Sync enabled" style="position:absolute;right:5px;bottom:2px;opacity:.4;font-size:11px" hidden>🔄</span>
            </article>
        `;

        this.shadowRoot.querySelector('task-sync-controls').task = this._task;
        this.updateSyncIcon();
        this.installExpansionHandlers();

        const textArea = this.shadowRoot.querySelector('.text');
        const priorityInput = this.shadowRoot.querySelector('.priority-input');
        priorityInput.value = this._task.priority ?? '';
        priorityInput.addEventListener('change', () => {
            const raw = priorityInput.value.trim();
            this.emit('task-priority-change', { priority: raw === '' ? null : Number(raw) });
        });
        textArea.value = this._task.text;
        this.resizeText(textArea);
        textArea.addEventListener('input', () => {
            this.resizeText(textArea);
            clearTimeout(this._saveTimer);
            this._saveTimer = setTimeout(() => this.emit('task-text-change', { text: textArea.value }), 550);
        });
        textArea.addEventListener('blur', () => {
            clearTimeout(this._saveTimer);
            if (textArea.value.trim() && textArea.value.trim() !== this._task.text) this.emit('task-text-change', { text: textArea.value });
            if (!textArea.value.trim()) textArea.value = this._task.text;
        });
        textArea.addEventListener('keydown', (event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') textArea.blur();
        });

        const planSelect = this.shadowRoot.querySelector('.plan-select');
        planSelect.append(new Option(t('error.messages.noPlan'), ''));
        for (const plan of this._plans) planSelect.append(new Option(plan.text, plan.id));
        planSelect.value = this._task.planId || '';
        planSelect.addEventListener('change', () => this.emit('task-plan-change', { planId: planSelect.value || null }));
        this.shadowRoot.querySelector('.open-plan').addEventListener('click', () => this.emit('planning-navigate', { targetKind: 'plans', targetId: this._task.planId }));

        const notesArea = this.shadowRoot.querySelector('.notes');
        notesArea.value = this._task.notes;
        notesArea.addEventListener('input', () => {
            clearTimeout(this._notesSaveTimer);
            this._notesSaveTimer = setTimeout(() => this.emit('task-notes-change', { notes: notesArea.value }), 550);
        });
        notesArea.addEventListener('blur', () => {
            clearTimeout(this._notesSaveTimer);
            if (notesArea.value.trim() !== this._task.notes) this.emit('task-notes-change', { notes: notesArea.value });
        });

        const promptsArea = this.shadowRoot.querySelector('.prompts');
        promptsArea.value = this._task.prompts;
        const savePrompts = () => {
            clearTimeout(this._promptsSaveTimer);
            if (promptsArea.value !== this._task.prompts) this.emit('task-prompts-change', { prompts: promptsArea.value });
        };
        promptsArea.addEventListener('input', () => {
            clearTimeout(this._promptsSaveTimer);
            this._promptsSaveTimer = setTimeout(savePrompts, 550);
        });
        promptsArea.addEventListener('blur', savePrompts);
        const contextArea = this.shadowRoot.querySelector('.agent-context');
        const criteriaArea = this.shadowRoot.querySelector('.agent-criteria');
        const toolSelect = this.shadowRoot.querySelector('.agent-tools');
        contextArea.value = this._task.agentContext || '';
        criteriaArea.value = this._task.agentCriteria || '';
        const refreshAgentTools = () => {
            const selected = new Set(this._task.agentTools || []);
            const catalog = window.taskimatic?.tools.list() || [];
            const names = [...new Set([...catalog.map(tool => tool.name), ...selected])];
            toolSelect.replaceChildren(...names.map(name => {
                const option = new Option(name, name, false, selected.has(name));
                option.title = catalog.find(tool => tool.name === name)?.description || 'Tool unavailable';
                return option;
            }));
        };
        refreshAgentTools();
        this._offAgentTools?.();
        this._offAgentTools = window.taskimatic?.tools.subscribe?.(refreshAgentTools);
        const saveAgent = () => {
            clearTimeout(this._agentSaveTimer);
            const patch = { agentContext: contextArea.value, agentCriteria: criteriaArea.value, agentTools: [...toolSelect.selectedOptions].map(option => option.value) };
            if (Object.entries(patch).some(([key, value]) => JSON.stringify(value) !== JSON.stringify(this._task[key]))) this.emit('task-agent-config-change', { patch });
        };
        for (const area of [contextArea, criteriaArea]) {
            area.addEventListener('input', () => { clearTimeout(this._agentSaveTimer); this._agentSaveTimer = setTimeout(saveAgent, 550); });
            area.addEventListener('blur', saveAgent);
        }
        toolSelect.addEventListener('change', saveAgent);
        const run = this._task.agentRun;
        this.shadowRoot.querySelector('.agent-run-status').textContent = run ? `Agent: ${run.status}${run.error ? ' — ' + run.error : ''}` : 'Ready. Select tools and a configured Meme model before running.';
        this.shadowRoot.querySelector('.agent-result').textContent = run?.result || '';
        this.shadowRoot.querySelector('.agent-run').disabled ||= run?.status === 'running';
        this.shadowRoot.querySelector('.agent-stop').disabled = run?.status !== 'running';
        this.shadowRoot.querySelector('.agent-run').onclick = () => { savePrompts(); saveAgent(); this.emit('task-agent-run'); };
        this.shadowRoot.querySelector('.agent-work-area').onclick = () => openTaskAgentPanel(window.taskimatic, this._task.id, 'work');
        this.shadowRoot.querySelector('.agent-messaging').onclick = () => openTaskAgentPanel(window.taskimatic, this._task.id, 'messages');
        this.shadowRoot.querySelector('.agent-stop').onclick = () => this.emit('task-agent-cancel');
        this.shadowRoot.querySelector('.agent-open-tools').onclick = async () => {
            openAgentToolbench(window.taskimatic.agentTools);
        };
        this.shadowRoot.querySelectorAll('[data-editor-tab]').forEach(tab => {
            tab.addEventListener('click', () => this.selectEditorTab(tab.dataset.editorTab, true));
            tab.addEventListener('keydown', event => {
                const tabs = [...this.shadowRoot.querySelectorAll('[data-editor-tab]')];
                const index = tabs.indexOf(tab);
                const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
                    : event.key === 'ArrowRight' ? (index + 1) % tabs.length
                    : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : -1;
                if (next < 0) return;
                event.preventDefault();
                this.selectEditorTab(tabs[next].dataset.editorTab);
                tabs[next].focus();
            });
        });
        this.updateEditorTabs();
        this.shadowRoot.querySelectorAll('input[name="estimatedMinutes"]').forEach(input => {
            input.addEventListener('change', () => {
                if (input.checked) this.emit('task-estimate-change', { estimatedMinutes: Number(input.value) });
            });
        });
        const agentSelect = this.shadowRoot.querySelector('.agent-select');
        agentSelect.append(new Option(t('error.messages.noNamedAgent'), ''));
        for (const agent of this._agents) agentSelect.append(new Option(agent.name, agent.id));
        for (const [label, action] of [[t('ui.text.addNamedAgent'), 'add'], [t('ui.text.manageNamedAgents'), 'manage']]) {
            const option = new Option(label, `__${action}_agent__`);
            option.dataset.action = action;
            agentSelect.append(option);
        }
        agentSelect.value = this._task.agentId || '';
        const agentForm = this.shadowRoot.querySelector('.agent-form');
        agentSelect.addEventListener('change', () => {
            const action = agentSelect.selectedOptions[0]?.dataset.action;
            if (action) {
                agentSelect.value = this._task.agentId || '';
                if (action === 'manage') this.emit('task-agents-manage');
                else { agentForm.hidden = false; agentForm.querySelector('input').focus(); }
            } else this.emit('task-agent-change', { agentId: agentSelect.value || null });
        });
        agentForm.addEventListener('submit', event => {
            event.preventDefault();
            const name = agentForm.querySelector('input').value.trim();
            if (name) this.emit('task-agent-create', { name });
        });
        this.shadowRoot.querySelector('.agent-cancel').addEventListener('click', () => { agentForm.hidden = true; agentSelect.focus(); });

        this.shadowRoot.querySelector('.complete-check').addEventListener('click', () => this.emit('task-status-toggle'));
        this.shadowRoot.querySelector('.today-check').addEventListener('change', (event) => this.emit('task-today-change', { today: event.target.checked }));
        this.shadowRoot.querySelector('.table-back')?.addEventListener('click', () => this.emit('task-table-back'));
        this.shadowRoot.querySelector('.tabled').addEventListener('change', (event) => this.emit('task-tabled-change', { tabled: event.target.checked }));
        this.shadowRoot.querySelectorAll('.timer').forEach((button) => button.addEventListener('click', () => this.emit('task-timer-toggle', { actor: button.dataset.actor })));

        const chips = this.shadowRoot.querySelector('.chips');
        for (const association of this._task.associations) {
            const chip = document.createElement('span');
            chip.className = 'chip';
            chip.style.setProperty('--chip-color', colorFor(association.type));
            const label = association.type === 'file' ? createFilePill(association) : document.createElement('span');
            label.className += ' chip-label';
            if (association.type !== 'file') label.textContent = `${association.type}: ${association.value}`;
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.textContent = '×';
            remove.setAttribute('aria-label', t('ui.text.removeValue0Value1', { value0: association.type, value1: association.value }));
            remove.addEventListener('click', () => this.emit('task-association-remove', { association }));
            chip.append(label, remove);
            chips.append(chip);
        }

        const addGroup = document.createElement('button');
        addGroup.type = 'button';
        addGroup.className = 'add-group';
        addGroup.textContent = t('ui.text.association');
        addGroup.addEventListener('click', () => {
            const editor = this.shadowRoot.querySelector('.group-editor');
            editor.hidden = !editor.hidden;
            if (!editor.hidden) this.shadowRoot.querySelector('.association-property-select').focus();
        });
        chips.append(addGroup);

        const linkPills = this.shadowRoot.querySelector('.link-pills');
        const links = extractTaskLinks(this._task);
        if (links.length) {
            linkPills.hidden = false;
            for (const link of links) {
                const anchor = document.createElement('a');
                anchor.className = 'link-pill';
                anchor.href = link.href;
                anchor.target = '_blank';
                anchor.rel = 'noopener noreferrer';
                anchor.textContent = link.label;
                anchor.title = link.href;
                linkPills.append(anchor);
            }
        }

        const typeInput = this.shadowRoot.querySelector('.group-type');
        const valueInput = this.shadowRoot.querySelector('.group-value');
        const propertyList = this.shadowRoot.querySelector('#property-types');
        for (const type of Object.keys(this._associationCatalog).filter((type) => !COMMON_PROPERTIES.includes(type)).sort()) {
            const option = document.createElement('option');
            option.value = type;
            propertyList.append(option);
        }
        const updateValueOptions = () => {
            const type = canonicalType(typeInput.value);
            const list = this.shadowRoot.querySelector('#association-values');
            list.replaceChildren(...(this._associationCatalog[type] || []).map((value) => {
                const option = document.createElement('option');
                option.value = value;
                return option;
            }));
            valueInput.placeholder = type === 'dependent-task' ? t('ui.text.chooseAnExistingTask') : t('ui.text.chooseOrTypeANewValue');
        };
        typeInput.addEventListener('input', updateValueOptions);
        typeInput.addEventListener('change', updateValueOptions);

        installFileAssociationEditor(this.shadowRoot.querySelector('.group-editor'), typeInput, valueInput, [...COMMON_PROPERTIES, ...Object.keys(this._associationCatalog)], association => this.emit('task-association-add', { association }));

        this.shadowRoot.querySelector('session-times').data = { taskId: this._task.id, sessions: this._task.sessions };

        const deleteButton = this.shadowRoot.querySelector('.delete');
        deleteButton.addEventListener('click', () => {
            if (deleteButton.classList.contains('armed')) {
                clearTimeout(this._confirmTimer);
                this.emit('task-delete');
                return;
            }
            deleteButton.classList.add('armed');
            deleteButton.textContent = t('ui.text.deleteClickAgain');
            this._confirmTimer = setTimeout(() => {
                deleteButton.classList.remove('armed');
                deleteButton.textContent = t('ui.text.delete');
            }, 3000);
        });

        this.shadowRoot.querySelectorAll('[data-compact-tab]').forEach(tab => {
            tab.addEventListener('click', () => {
                this.selectCompactTab(tab.dataset.compactTab, true);
            });
            tab.addEventListener('keydown', event => {
                const tabs = [...this.shadowRoot.querySelectorAll('[data-compact-tab]')];
                const index = tabs.indexOf(tab);
                const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
                    : event.key === 'ArrowRight' ? (index + 1) % tabs.length
                    : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : -1;
                if (next < 0) return;
                event.preventDefault();
                this.selectCompactTab(tabs[next].dataset.compactTab);
                tabs[next].focus();
            });
        });
        this._compactLayoutActive = undefined;
        this.updateCompactTabs();
        this.updateCompactLayout();
        this.setExpanded(this._expanded);
        this._clockDayKey = '';
        this._clockMinute = -1;
        this.updateClock(Date.now(), true);
    }

    updateClock(now = Date.now(), force = false) {
        if (!this._task) return;
        const { key: dayKey } = currentDay(now);
        const minute = Math.floor(now / 60000);
        const dayChanged = dayKey !== this._clockDayKey;
        const runningHuman = Boolean(this._task.activeTimers.human);
        const runningAgent = Boolean(this._task.activeTimers.agent);
        const updateActor = (actor, running) => {
            if (!force && !dayChanged && !running) return;
            const label = actor === 'human' ? t('ui.text.human') : t('ui.text.agent');
            setText(
                this.shadowRoot.querySelector(`.timer.${actor}`),
                `${running ? '■' : '▶'} ${label} ${formatDuration(durationTodayForTask(this._task, actor, now))}`
            );
            if (force || running) {
                setText(
                    this.shadowRoot.querySelector(`.${actor}-total`),
                    `${label} ${formatDuration(durationForTask(this._task, actor, true, now), true)}`
                );
            }
        };
        updateActor('human', runningHuman);
        updateActor('agent', runningAgent);
        if (force || minute !== this._clockMinute) {
            const tabledDuration = this._task.tabled && this._task.tabledAt
                ? t('ui.text.tabledValue0', { value0: formatAge(this._task.tabledAt, new Date(now)) })
                : '';
            setText(this.shadowRoot.querySelector('.age'), t('ui.text.ageValue0Value1', { value0: formatAge(this._task.createdAt, new Date(now)), value1: tabledDuration }));
        }
        this._clockDayKey = dayKey;
        this._clockMinute = minute;
    }

    resizeText(textarea) {
        textarea.style.height = 'auto';
        textarea.style.height = `${Math.min(150, Math.max(30, textarea.scrollHeight))}px`;
    }
}
customElements.define('task-item', TaskItem);
