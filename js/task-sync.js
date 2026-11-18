// Outbound task synchronization. Pending work and remote IDs survive reloads.
export const SYNC_PROVIDERS = { google: 'Google', microsoft: 'Microsoft', apple: 'Apple' };
const storageKey = 'taskimatic:sync:v1';
function load() { try { return JSON.parse(localStorage.getItem(storageKey)) || {}; } catch { return {}; } }
const saved = load();
export const syncState = { settings: saved.settings || {}, tasks: saved.tasks || {}, links: saved.links || {}, pending: saved.pending || {}, status: {}, error: '' };
let connector, workspace, busy = false, timer;
function persist() { localStorage.setItem(storageKey, JSON.stringify(syncState)); }
function notify() { document.dispatchEvent(new CustomEvent('taskimatic:sync')); }
export function choices(id, provider, task) {
    const defaults = syncState.settings[provider] || {};
    const own = syncState.tasks[id]?.[provider] || {};
    return { tasks: own.tasks ?? !!defaults.tasks, calendar: own.calendar ?? (!!defaults.calendar && !!task?.today && !task?.tabled && task?.status !== 'done') };
}
export function isSyncing(task) { return Object.keys(SYNC_PROVIDERS).some(p => { const c = choices(task.id, p, task); return syncState.status[p] && (c.tasks || c.calendar); }); }
export function setSyncChoice(id, provider, field, value) {
    const target = id ? ((syncState.tasks[id] ||= {})[provider] ||= {}) : (syncState.settings[provider] ||= {});
    target[field] = value;
    reconcile(); persist(); notify();
}
function reconcile() {
    if (!workspace) return;
    const tasks = new Map(workspace.tasks.map(task => [task.id, task]));
    for (const id of new Set([...tasks.keys(), ...Object.keys(syncState.links)])) {
        const task = tasks.get(id);
        for (const provider of Object.keys(SYNC_PROVIDERS)) {
            const c = task ? choices(id, provider, task) : {};
            for (const kind of ['tasks', 'calendar']) {
                const key = `${id}:${provider}:${kind}`;
                const link = syncState.links[id]?.[provider]?.[kind];
                const payload = task && c[kind] ? { task, marker: !!syncState.settings[provider]?.marker, day: kind === 'calendar' ? new Date().toDateString() : null } : null;
                // Disabling task sync leaves the remote task intact; calendar removal
                // removes the owned event so Today changes do not leave stale events.
                if (!payload && !(link && (kind === 'calendar' || !task))) { delete syncState.pending[key]; continue; }
                const signature = JSON.stringify(payload);
                if (link?.signature !== signature) syncState.pending[key] = { id, provider, kind, payload, signature };
            }
        }
    }
    persist(); schedule();
}
function schedule(delay = 500) { clearTimeout(timer); timer = setTimeout(drain, delay); }
async function apply(job) {
    const { id, provider, kind, payload, signature } = job;
    const tools = connector.providers[provider];
    const links = (syncState.links[id] ||= {});
    const linked = (links[provider] ||= {});
    const previous = linked[kind];
    if (!payload) {
        if (kind === 'calendar') await tools.calendar.deleteEvent(previous.id);
        else await tools.tasks.delete(previous.id, previous.list);
        delete linked[kind]; return;
    }
    const { task, marker } = payload;
    let remote, list = previous?.list;
    if (kind === 'tasks') {
        if (provider === 'microsoft' && !list) {
            const result = await tools.tasks.listLists();
            list = (Array.isArray(result) ? result : result.value || result.items || [])[0]?.id;
            if (!list) throw new Error('No task list is available. Create a list in Microsoft To Do first.');
        }
        const patch = { title: task.text, notes: task.notes || '', status: task.status === 'done' ? 'completed' : provider === 'microsoft' ? 'notStarted' : 'needsAction' };
        remote = previous ? await tools.tasks.update(previous.id, patch, list) : await tools.tasks.create(patch, list);
        if (!previous && task.status === 'done') await tools.tasks.update(remote.id, patch, list);
    } else {
        const day = new Date(); day.setHours(0, 0, 0, 0);
        const date = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        const start = date(day); day.setDate(day.getDate() + 1);
        const patch = { summary: task.text, description: [task.notes, marker ? '[+@$<]' : ''].filter(Boolean).join('\n\n'), start, end: date(day), allDay: true };
        if (previous) {
            const { allDay, ...update } = patch;
            remote = await tools.calendar.updateEvent(previous.id, update);
        } else remote = await tools.calendar.newEvent(patch);
    }
    const remoteId = previous?.id || remote?.id;
    if (!remoteId) throw new Error('The provider did not return an ID for the synced item.');
    linked[kind] = { id: remoteId, list, signature };
}
export async function drain() {
    if (busy || !connector) return;
    busy = true;
    try {
        for (const [key, job] of Object.entries(syncState.pending)) {
            if (!syncState.status[job.provider]) continue;
            try {
                await apply(job);
                if (syncState.pending[key] === job) delete syncState.pending[key];
                syncState.error = '';
            } catch (error) { syncState.error = `${SYNC_PROVIDERS[job.provider]}: ${error.message}`; break; }
            finally { persist(); }
            connector._calendar?.refresh();
        }
    } finally { busy = false; notify(); if (Object.keys(syncState.pending).length) schedule(30000); }
}
export function installTaskSync(element, host) {
    connector = element; workspace = host;
    const refresh = async () => { syncState.status = await connector.refreshStatus(); reconcile(); notify(); };
    document.addEventListener('taskimatic:change', reconcile);
    window.addEventListener('tasktime:auth-changed', refresh);
    window.addEventListener('gtools:auth-expired', refresh);
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
    host.ready.then(refresh);
}
