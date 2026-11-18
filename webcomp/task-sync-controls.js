import { SYNC_PROVIDERS, syncState, choices, setSyncChoice } from '../js/task-sync.js';
class TaskSyncControls extends HTMLElement {
    connectedCallback() { this.onSync = () => this.render(); document.addEventListener('taskimatic:sync', this.onSync); this.render(); }
    disconnectedCallback() { document.removeEventListener('taskimatic:sync', this.onSync); }
    set task(value) { this._task = value; this.render(); }
    render() {
        const task = this._task;
        const providers = Object.keys(SYNC_PROVIDERS).filter(p => syncState.status[p]);
        this.innerHTML = providers.map(p => {
            const c = task ? choices(task.id, p, task) : syncState.settings[p] || {};
            const check = (field, label) => `<label style="display:inline-flex;gap:5px;align-items:center;margin:4px"><input type="checkbox" data-provider="${p}" data-field="${field}" ${c[field] ? 'checked' : ''}>${label}</label>`;
            return `<fieldset style="border:1px solid var(--line,#cfc8b8);border-radius:6px;margin:6px 0"><legend>${SYNC_PROVIDERS[p]}</legend>${check('calendar', task ? 'Calendar' : 'Put Today Tasks in Calendar')}${check('tasks', task ? 'Tasks' : 'Keep Tasks Synced')}${!task && c.calendar ? check('marker', 'Put &quot;[+@$&lt;]&quot; in the event description to identify taskimatic tasks') : ''}</fieldset>`;
        }).join('') || '<p>No active data connections.</p>';
        const status = document.createElement('small');
        status.textContent = syncState.error || (Object.keys(syncState.pending).length ? `${Object.keys(syncState.pending).length} updates queued` : '');
        status.setAttribute('role', 'status'); this.append(status);
        this.querySelectorAll('input').forEach(input => input.addEventListener('change', () => setSyncChoice(task?.id, input.dataset.provider, input.dataset.field, input.checked)));
    }
}
customElements.define('task-sync-controls', TaskSyncControls);
