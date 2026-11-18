import { PROCESS_STEPS } from '../js/task-guidance.js';

const html = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const entity = kind => kind[0].toUpperCase() + kind.slice(1, -1);
const seenKey = 'taskimatic:guide-seen-v1';

export class TaskGuide extends HTMLElement {
    constructor() {
        super();
        this.attachShadow({ mode: 'open' });
        this.mode = 'tap';
        this.useAI = false;
        this.step = null;
        this.parentId = '';
        this.busy = false;
        this.onConnection = () => this.updateAgentButton();
    }

    async connectedCallback() {
        if (this._mounted) return;
        this._mounted = true;
        this.render();
        document.addEventListener('taskimatic:guidance-connection', this.onConnection);
        const workspace = this.closest('task-workspace');
        await workspace?.ready;
        if (!this.isConnected) return;
        let seen = false;
        try { seen = localStorage.getItem(seenKey) === 'true'; } catch { /* Storage is optional. */ }
        if (seen || !workspace || ['tasks', 'plans', 'goals', 'wants'].some(kind => workspace[kind].length)) return;
        const otherDialog = document.querySelector('dialog[open]');
        if (otherDialog) otherDialog.addEventListener('close', () => { if (this.isConnected) this.open(); }, { once: true });
        else this.open();
    }

    disconnectedCallback() {
        document.removeEventListener('taskimatic:guidance-connection', this.onConnection);
        this._mounted = false;
    }

    render() {
        this.shadowRoot.innerHTML = `
            <style>
                :host { font: inherit; color: var(--ink, #18242b); }
                * { box-sizing: border-box; }
                button, input, textarea, select { font: inherit; color: inherit; }
                button { cursor: pointer; border: 1px solid var(--ink, #18242b); border-radius: 8px; padding: 8px 12px; min-height: 38px; background: var(--panel, #fffdf7); }
                button:hover { background: var(--paper, #f3efe4); }
                button:disabled { cursor: default; opacity: .5; }
                button:focus-visible, input:focus-visible, textarea:focus-visible, select:focus-visible { outline: 3px solid var(--blue, #315f91); outline-offset: 2px; }
                dialog { color: inherit; background: var(--panel, #fffdf7); width: min(660px, calc(100vw - 24px)); max-height: calc(100dvh - 32px); border: 1px solid var(--ink, #18242b); border-radius: 16px; padding: 22px; box-shadow: 5px 6px 0 rgba(24,36,43,.2); }
                dialog::backdrop { background: rgba(24,36,43,.42); }
                header, .actions, .modes { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
                header { justify-content: space-between; }
                h2 { font-size: 1.5em; margin: 0; }
                h3 { font-size: 1.15em; margin: 12px 0 6px; }
                p { line-height: 1.5; }
                .muted, small { color: var(--muted, #697177); }
                .path { font-weight: 750; padding: 12px; background: var(--paper, #f3efe4); border-radius: 8px; line-height: 1.7; }
                .choices { display: grid; gap: 8px; margin: 16px 0; }
                .choices button { text-align: left; padding: 12px; }
                .choices small { display: block; margin-top: 4px; }
                .modes button[aria-pressed="true"], .primary { color: white; background: var(--ink, #18242b); }
                .primary:hover { background: var(--blue, #315f91); }
                label { display: grid; gap: 5px; margin: 12px 0; }
                .ai-choice { display: flex; align-items: center; gap: 8px; }
                .ai-choice input { width: auto; }
                textarea, input, select { width: 100%; min-width: 0; padding: 9px; border: 1px solid var(--line, #cfc8b8); border-radius: 7px; background: var(--panel, #fffdf7); }
                textarea { min-height: 75px; resize: vertical; }
                textarea[readonly] { min-height: 150px; }
                .actions { margin-top: 16px; }
                .error { color: var(--accent-dark, #b93621); }
                [hidden] { display: none !important; }
                dl { overflow-wrap: anywhere; }
                dt { font-weight: 750; margin-top: 12px; }
                dd { margin: 4px 0; white-space: pre-wrap; line-height: 1.5; }
                @media (max-width: 520px) { dialog { padding: 16px; } .modes button { flex: 1; } }
            </style>
            <button class="launch" type="button">Guide</button>
            <dialog aria-labelledby="guide-title">
                <header><h2 id="guide-title">Make time for what matters</h2><button class="close" type="button" aria-label="Close guide">Close</button></header>
                <div class="body"></div>
                <p class="status" role="status" aria-live="polite"></p>
            </dialog>`;
        this.dialog = this.shadowRoot.querySelector('dialog');
        this.shadowRoot.querySelector('.launch').addEventListener('click', () => this.open());
        this.shadowRoot.querySelector('.close').addEventListener('click', () => this.close());
        this.dialog.addEventListener('close', () => {
            try { localStorage.setItem(seenKey, 'true'); } catch { /* Storage is optional. */ }
            this.shadowRoot.querySelector('.launch').focus();
        });
        this.showWelcome();
    }

    open() {
        if (this.dialog.open) return;
        this.dialog.showModal();
    }

    close() { this.dialog.close(); }
    get api() { return window.taskimatic; }
    get body() { return this.shadowRoot.querySelector('.body'); }
    status(message = '', error = false) {
        const status = this.shadowRoot.querySelector('.status');
        status.textContent = message;
        status.classList.toggle('error', error);
    }

    showWelcome() {
        this.step = null;
        this.status();
        this.body.innerHTML = `
            <p>Welcome to Taskimatic. Start with what you want to change, or list the tasks already on your mind. You can work in either direction.</p>
            <p class="path">Want (<em>Witness A Necessary Truth</em>) ↔ Goal (<em>Get One Achievable Landmark</em>) ↔ Plan (<em>Procedurally List Actions Necessary</em>) ↔ Task (<em>The Action-Specific Keys</em>)</p>
            <p class="muted">A Want names a desired change and may need several Goals to become true. Each Goal is a clear outcome; a Plan describes an approach; Tasks are concrete actions.</p>
            <label class="ai-choice"><input type="checkbox" ${this.useAI ? 'checked' : ''}> Use AI to talk through my choice</label>
            <div class="choices">${PROCESS_STEPS.filter(step => step.startup).map(step => `<button type="button" data-step="${step.id}">${html(step.label)}<small>${html(step.question)}</small></button>`).join('')}</div>
            <p class="muted">Without AI, the guide helps you shape and review each record. Nothing is saved until you choose to save.</p>
            <div class="actions"><button class="later" type="button">Explore on my own</button></div>`;
        this.body.querySelector('.ai-choice input').addEventListener('change', async event => {
            this.useAI = event.target.checked;
            if (!this.useAI) { this.status(); return; }
            this.status('Connecting to your assistant…');
            try {
                if (!window.ensureTaskAssistant) throw new Error('The assistant is unavailable in this copy of Taskimatic.');
                await window.ensureTaskAssistant();
                if (this.useAI) this.status('Assistant ready. Choose where to begin.');
            } catch (error) {
                this.useAI = false;
                event.target.checked = false;
                this.status(error.message, true);
            }
        });
        this.body.querySelectorAll('[data-step]').forEach(button => button.addEventListener('click', () => this.chooseStep(button.dataset.step)));
        this.body.querySelector('.later').addEventListener('click', () => this.close());
    }

    async chooseStep(id, parentId = '') {
        const step = PROCESS_STEPS.find(item => item.id === id);
        if (!step || this.busy) return;
        if (this.useAI) {
            this.busy = true;
            this.status('Opening your assistant…');
            try {
                if (!window.ensureTaskAssistant) throw new Error('The assistant is unavailable in this copy of Taskimatic. Uncheck Use AI to continue here.');
                await window.ensureTaskAssistant();
                this.close();
                await this.api.prompts.start(id, { mode: 'tap' });
            } catch (error) {
                if (!this.dialog.open) this.open();
                this.status(error.message, true);
            } finally { this.busy = false; }
            return;
        }
        this.step = step;
        this.parentId = parentId;
        this.status('Loading…');
        try {
            if (['infer-plans', 'infer-goals', 'infer-wants'].includes(id)) {
                const sourceKind = { 'infer-plans': 'Tasks', 'infer-goals': 'Plans', 'infer-wants': 'Goals' }[id];
                this.sources = await this.api.tools.call(`list${sourceKind}`);
                this.renderReverse();
                this.status();
                return;
            }
            const parents = step.parentKind ? await this.api.tools.call(`list${entity(step.parentKind)}s`) : [];
            if (this.step !== step) return;
            this.parents = parents;
            this.renderDraft();
            this.status();
        } catch (error) { this.status(error.message, true); }
    }

    renderReverse() {
        const step = this.step;
        const source = { 'infer-plans': 'tasks', 'infer-goals': 'plans', 'infer-wants': 'goals' }[step.id];
        const selected = this.sourceIds || [];
        this.body.innerHTML = `<h3 tabindex="-1">${html(step.question)}</h3><p>${html(step.hint)}</p><p>Select the ${source} that belong together. You can repeat this for another group.</p><form>
            <fieldset><legend>From these ${source}</legend>${this.sources.map(item => `<label class="ai-choice"><input type="checkbox" name="sourceId" value="${html(item.id)}" ${selected.includes(item.id) ? 'checked' : ''}> ${html(item.text)}</label>`).join('')}</fieldset>
            ${step.fields.map(field => `<label>${html(field.label)}<textarea name="${field.key}" ${field.required ? 'required' : ''}>${html(this.reverseDraft?.[field.key])}</textarea></label>`).join('')}
            <div class="actions"><button class="primary" type="submit">Review ${entity(step.kind).toLowerCase()}</button><button class="back" type="button">Back</button></div></form>`;
        this.body.querySelector('form').addEventListener('submit', event => {
            event.preventDefault();
            const form = event.currentTarget;
            const ids = new FormData(form).getAll('sourceId');
            if (!ids.length) { this.status(`Select at least one ${source.slice(0, -1)}.`, true); return; }
            this.sourceIds = ids;
            this.reverseDraft = Object.fromEntries(step.fields.map(field => [field.key, form.elements[field.key].value.trim()]));
            this.body.innerHTML = `<h3 tabindex="-1">Review ${entity(step.kind).toLowerCase()}</h3><p>${html(this.reverseDraft.text)}</p><p>Link ${ids.length} ${source} to this ${entity(step.kind).toLowerCase()}?</p><div class="actions"><button class="save primary" type="button">Save and link</button><button class="edit" type="button">Edit</button></div>`;
            this.body.querySelector('.save').addEventListener('click', () => this.saveReverse());
            this.body.querySelector('.edit').addEventListener('click', () => this.renderReverse());
        });
        this.body.querySelector('.back').addEventListener('click', () => this.showWelcome());
        this.body.querySelector('h3').focus();
    }

    async saveReverse() {
        if (this.busy) return;
        this.busy = true;
        const step = this.step;
        const spec = { 'infer-plans': ['createPlan', 'updateTask', 'planId'], 'infer-goals': ['createGoal', 'updatePlan', 'goalId'], 'infer-wants': ['createWant', 'updateGoal', 'wantId'] }[step.id];
        this.body.querySelector('.save').disabled = true;
        try {
            const record = this.pendingReverseRecord || await this.api.tools.call(spec[0], { input: this.reverseDraft });
            this.pendingReverseRecord = record;
            const linked = [];
            for (const id of this.sourceIds) {
                try { await this.api.tools.call(spec[1], { id, patch: { [spec[2]]: record.id } }); linked.push(id); }
                catch (error) {
                    this.sourceIds = this.sourceIds.filter(sourceId => !linked.includes(sourceId));
                    this.status(`${linked.length} linked; ${this.sourceIds.length} remain. ${error.message}`, true);
                    this.body.querySelector('.save').disabled = false;
                    return;
                }
            }
            this.sourceIds = null;
            this.reverseDraft = null;
            this.pendingReverseRecord = null;
            this.showSaved(record);
        } catch (error) { this.status(error.message, true); this.body.querySelector('.save').disabled = false; }
        finally { this.busy = false; }
    }

    renderDraft(draft = {}) {
        const step = this.step;
        this.body.innerHTML = `
            <p class="muted">${html(step.label)} · ${html(this.mode[0].toUpperCase() + this.mode.slice(1))}</p>
            <h3 tabindex="-1">${html(step.question)}</h3><p>${html(step.hint)}</p>
            <form>
                ${step.parentKind ? `<label>From this ${entity(step.parentKind).toLowerCase()}<select name="parentId" required><option value="">Choose a ${entity(step.parentKind).toLowerCase()}</option>${this.parents.map(parent => `<option value="${html(parent.id)}" ${parent.id === this.parentId ? 'selected' : ''}>${html(parent.text)}</option>`).join('')}</select></label>${this.parents.length ? '' : '<p class="muted">Create a parent first to keep this work connected.</p><button class="parent-first" type="button">Start one step earlier</button>'}` : ''}
                ${step.fields.map(field => `<label>${html(field.label)}${field.type === 'date' ? `<input type="date" name="${field.key}" value="${html(draft[field.key])}">` : `<textarea name="${field.key}" ${field.required ? 'required maxlength="1000"' : `maxlength="${field.key === 'notes' || field.key === 'successCriteria' ? 10000 : 50000}"`}>${html(draft[field.key])}</textarea>`}</label>`).join('')}
                <div class="actions"><button class="review primary" type="submit">Review draft</button><button class="back" type="button">Choose another process</button></div>
            </form>`;
        const form = this.body.querySelector('form');
        form.addEventListener('submit', event => {
            event.preventDefault();
            const values = Object.fromEntries(new FormData(form));
            this.parentId = values.parentId || '';
            delete values.parentId;
            values.text = values.text.trim();
            if (!values.text) { this.status('Give this draft a title before reviewing.', true); return; }
            if (step.id === 'capture-tasks') {
                values.text = values.text.split(/\r?\n/).map(text => text.trim()).filter(Boolean).join('\n');
            }
            this.renderReview(values);
        });
        this.body.querySelector('.back').addEventListener('click', () => this.showWelcome());
        this.body.querySelector('.parent-first')?.addEventListener('click', () => this.chooseStep({ wants: 'clarify-want', goals: 'clarify-goals', plans: 'clarify-plans' }[step.parentKind]));
        this.body.querySelector('h3').focus();
    }

    updateAgentButton() {
        const send = this.body.querySelector('.send');
        if (!send) return;
        send.disabled = !this.api?.prompts.connected || this.busy;
        this.body.querySelector('.connection').textContent = this.api?.prompts.connected ? 'Your assistant is connected.' : 'No assistant is connected yet. You can copy the prompt or use the guided form.';
    }

    async preparePrompt(send) {
        if (this.busy) return;
        const step = this.step;
        const values = Object.fromEntries(new FormData(this.body.querySelector('form')));
        const options = { mode: this.mode, parentId: values.parentId || null, userInput: JSON.stringify(Object.fromEntries(Object.entries(values).filter(([key]) => key !== 'parentId'))) };
        this.busy = true;
        this.updateAgentButton();
        this.status(send ? 'Sending to your assistant…' : 'Preparing prompt…');
        try {
            if (send) {
                await this.api.prompts.start(step.id, options);
                this.status('Sent to your assistant. Continue the conversation there. Your local draft has not been saved.');
            } else {
                const request = await this.api.prompts.prepare(step.id, options);
                if (this.step !== step) return;
                this.body.querySelector('.prompt-output').hidden = false;
                this.body.querySelector('.prompt-output textarea').value = request.prompt;
                this.body.querySelector('.copy').hidden = false;
                this.status('Prompt ready. Review it, then copy it to your assistant.');
            }
        } catch (error) { this.status(error.message, true); }
        finally { this.busy = false; this.updateAgentButton(); }
    }

    renderReview(draft) {
        const step = this.step;
        const parent = this.parents.find(item => item.id === this.parentId);
        this.status();
        if (step.id === 'capture-tasks') {
            const tasks = draft.text.split('\n');
            this.body.innerHTML = `<h3 tabindex="-1">Review your tasks</h3><p>Save these ${tasks.length} tasks as separate records. You can organize them into plans later.</p><ul>${tasks.map(task => `<li>${html(task)}</li>`).join('')}</ul><div class="actions"><button class="save primary" type="button">Save tasks</button><button class="edit" type="button">Edit list</button></div>`;
            this.body.querySelector('.edit').addEventListener('click', () => this.renderDraft(draft));
            this.body.querySelector('.save').addEventListener('click', () => this.saveDraft(draft));
            this.body.querySelector('h3').focus();
            return;
        }
        this.body.innerHTML = `<h3 tabindex="-1">Review your ${entity(step.kind).toLowerCase()}</h3><p>Save this draft when it expresses what you mean. You can refine it later.</p>
            ${parent ? `<p>Linked to: <strong>${html(parent.text)}</strong></p>` : ''}
            <dl>${step.fields.filter(field => draft[field.key]).map(field => `<dt>${html(field.label)}</dt><dd>${html(draft[field.key])}</dd>`).join('')}</dl>
            <div class="actions"><button class="save primary" type="button">Save ${entity(step.kind).toLowerCase()}</button><button class="edit" type="button">Edit draft</button></div>`;
        this.body.querySelector('.edit').addEventListener('click', () => this.renderDraft(draft));
        this.body.querySelector('.save').addEventListener('click', () => this.saveDraft(draft));
        this.body.querySelector('h3').focus();
    }

    async saveDraft(draft) {
        if (this.busy) return;
        this.busy = true;
        const button = this.body.querySelector('.save');
        button.disabled = true;
        this.body.querySelector('.edit').disabled = true;
        try {
            if (this.step.id === 'capture-tasks') {
                const saved = [];
                const remaining = draft.text.split('\n');
                while (remaining.length) {
                    try { saved.push(await this.api.tools.call('createTask', { input: { text: remaining[0] } })); }
                    catch (error) {
                        this.renderReview({ text: remaining.join('\n') });
                        this.status(`${saved.length} tasks saved; ${remaining.length} remain. ${error.message}`, true);
                        return;
                    }
                    remaining.shift();
                }
                this.sourceIds = saved.map(task => task.id);
                this.showSaved({ text: `${saved.length} tasks`, id: saved[0].id, taskIds: this.sourceIds });
                return;
            }
            const input = { ...draft };
            if (Object.hasOwn(input, 'targetDate') && !input.targetDate) input.targetDate = null;
            const record = this.step.parentKind
                ? await this.api.tools.call('createChild', { kind: this.step.parentKind, id: this.parentId, input })
                : await this.api.tools.call('createWant', { input });
            this.showSaved(record);
        } catch (error) {
            this.status(`Draft kept. ${error.message}`, true);
            button.disabled = false;
            this.body.querySelector('.edit').disabled = false;
        } finally { this.busy = false; }
    }

    showSaved(record) {
        const step = this.step;
        this.status();
        this.body.innerHTML = `<h3 tabindex="-1">${html(entity(step.kind))} saved</h3><p>${html(record.text)}</p><p class="muted">Keep going while it is useful, or come back when you are ready.</p>
            <div class="actions">${step.next ? `<button class="next primary" type="button">${html(PROCESS_STEPS.find(item => item.id === step.next).label)}</button>` : ''}${step.id === 'capture-tasks' && this.api?.prompts.connected ? '<button class="organize primary" type="button">Organize tasks into plans with assistant</button>' : ''}<button class="another" type="button">Add another ${entity(step.kind).toLowerCase()}</button><button class="done" type="button">Done for now</button></div>`;
        this.body.querySelector('.next')?.addEventListener('click', () => this.chooseStep(step.next, record.id));
        this.body.querySelector('.organize')?.addEventListener('click', async () => {
            this.status('Sending to your assistant…');
            try {
                await this.api.prompts.start('infer-plans', { mode: this.mode, userInput: JSON.stringify({ taskIds: record.taskIds }) });
                this.status('Sent to your assistant. Continue organizing there.');
            } catch (error) { this.status(error.message, true); }
        });
        this.body.querySelector('.another').addEventListener('click', () => this.chooseStep(step.id, this.parentId));
        this.body.querySelector('.done').addEventListener('click', () => this.close());
        this.body.querySelector('h3').focus();
    }
}

export function installTaskGuide() {
    if (!customElements.get('task-guide')) customElements.define('task-guide', TaskGuide);
}
