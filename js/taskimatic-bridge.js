/**
 * taskimatic bridge: lets allowlisted sister apps (MENTIC) show this browser's tasks and plans.
 *
 * bridge.html is loaded in an iframe by the other app. The workspace lives only in this origin's
 * OPFS / IndexedDB, so this page reads it (never writes) and answers over postMessage.
 *
 * Protocol (all messages are objects with a `type`):
 * bridge → parent  { type: 'taskimatic:ready', version, access, reason? }  access: 'granted' | 'needs-gesture' | 'denied' | 'unavailable'
 *   parent → bridge  { type: 'taskimatic:get-workspace', id }
 *   bridge → parent  { type: 'taskimatic:workspace', id, version, uses, storage, readAt, lastActivityAt,
 *                      counts, tasks, plans, goals }
 *   bridge → parent  { type: 'taskimatic:error', id, message }
 *
 * Only a trimmed, read-only projection leaves this origin: no agent transcripts, prompts or attached files.
 */

const VERSION = 1;
const DB_NAME = 'taskimatic-local';           // keep in step with js/task-model.js
const OPFS_DIR = 'taskimatic';                 // keep in step with js/task-repository.js
const OPFS_FILE = 'workspace.json';
const LOCK_NAME = 'taskimatic-workspace-storage';

// Origins allowed to read. Exact entries, then suffix rules for our own domains.
const ALLOWED_ORIGINS = new Set([
    'https://taskimatic.com', 'https://www.taskimatic.com', 'https://net.taskimatic.com',
    'https://mentic.com', 'https://www.mentic.com'
]);
const ALLOWED_SUFFIXES = ['.taskimatic.com', '.mentic.com'];

function isAllowedOrigin(origin) {
    try {
        const url = new URL(origin);
        if (ALLOWED_ORIGINS.has(url.origin)) return true;
        if (url.protocol === 'https:' && ALLOWED_SUFFIXES.some(suffix => url.hostname.endsWith(suffix))) return true;
        // Local development of either app.
        return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.hostname.endsWith('.localhost');
    } catch {
        return false;
    }
}

function parentOrigin() {
    const ancestor = location.ancestorOrigins?.[0];
    if (ancestor) return ancestor;
    try { return document.referrer ? new URL(document.referrer).origin : ''; } catch { return ''; }
}

// Storage handles: the normal globals, or the unpartitioned ones Storage Access hands back.
let storage = { indexedDB: globalThis.indexedDB, getDirectory: () => navigator.storage.getDirectory() };

// Registrable-domain approximation; enough for our own .com domains and local development.
function siteOf(origin) {
    const host = new URL(origin).hostname;
    if (host === 'localhost' || host.endsWith('.localhost')) return 'localhost';
    if (/^[\d.]+$/.test(host) || host.includes(':') || host.startsWith('[')) return host;
    return host.split('.').slice(-2).join('.');
}

// Same-site parents (net.taskimatic.com) see first-party storage. Cross-site parents (mentic.com)
// get partitioned storage even when cookies are allowed, so they need a Storage Access grant.
async function storageAccessState(origin) {
    if (window.parent === window || siteOf(origin) === siteOf(location.origin)) return 'granted';
    if (!document.requestStorageAccess) return 'unavailable';
    try {
        const permission = await navigator.permissions?.query({ name: 'storage-access' });
        if (permission?.state === 'granted') {
            await requestAccess(); // A remembered grant needs no fresh click.
            return 'granted';
        }
    } catch { /* permission name unsupported; fall through to the button */ }
    return 'needs-gesture';
}

async function requestAccess() {
    // Chrome 125+ returns unpartitioned IndexedDB/OPFS handles; other browsers ignore the
    // argument and grant first-party storage to the frame instead.
    const handle = await document.requestStorageAccess({ indexedDB: true, getDirectory: true });
    if (handle && typeof handle === 'object') {
        storage = {
            indexedDB: handle.indexedDB || globalThis.indexedDB,
            getDirectory: handle.getDirectory ? () => handle.getDirectory() : () => navigator.storage.getDirectory()
        };
    }
}

function idbRequest(request) {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

// Open the app's database without ever creating or upgrading it.
async function openExistingDb() {
    const idb = storage.indexedDB;
    if (!idb) return null;
    if (idb.databases) {
        const list = await idb.databases().catch(() => null);
        if (list && !list.some(db => db.name === DB_NAME)) return null;
    }
    return new Promise(resolve => {
        const request = idb.open(DB_NAME);
        request.onupgradeneeded = () => request.transaction.abort(); // database did not exist
        request.onsuccess = () => {
            const db = request.result;
            db.onversionchange = () => db.close(); // never block taskimatic's own upgrades
            resolve(db);
        };
        request.onerror = () => resolve(null);
        request.onblocked = () => resolve(null);
    });
}

async function readIndexedDb(db, kinds) {
    const present = kinds.filter(kind => db.objectStoreNames.contains(kind));
    if (!present.length) return null;
    const transaction = db.transaction(present, 'readonly');
    const entries = await Promise.all(present.map(async kind => [kind, await idbRequest(transaction.objectStore(kind).getAll())]));
    return Object.fromEntries(entries);
}

async function readBackend(db) {
    if (!db?.objectStoreNames.contains('__storage')) return null;
    const record = await idbRequest(db.transaction('__storage', 'readonly').objectStore('__storage').get('backend')).catch(() => null);
    return record?.value ?? null;
}

async function readOpfs() {
    try {
        const root = await storage.getDirectory();
        const directory = await root.getDirectoryHandle(OPFS_DIR);
        const file = await directory.getFileHandle(OPFS_FILE);
        const text = await (await file.getFile()).text();
        if (!text) return null;
        const saved = JSON.parse(text);
        return saved?.version === 1 && saved.workspace ? saved.workspace : null;
    } catch {
        return null; // No OPFS, or taskimatic never used it here.
    }
}

// Mirrors TaskRepository: a backend marker of 'indexeddb' means IndexedDB is current; otherwise OPFS wins.
async function readWorkspace() {
    const kinds = ['tasks', 'plans', 'goals', 'wants'];
    const read = async () => {
        const db = await openExistingDb();
        try {
            const backend = db ? await readBackend(db) : null;
            if (backend !== 'indexeddb') {
                const opfs = await readOpfs();
                if (opfs) return { storage: 'opfs', workspace: opfs };
            }
            const idb = db ? await readIndexedDb(db, kinds) : null;
            return idb ? { storage: 'indexeddb', workspace: idb } : { storage: 'none', workspace: {} };
        } finally {
            db?.close();
        }
    };
    // A shared lock waits out an in-flight save without blocking other readers.
    return navigator.locks?.request ? navigator.locks.request(LOCK_NAME, { mode: 'shared' }, read) : read();
}

const text = (value, max) => String(value ?? '').slice(0, max);

function projectTask(task) {
    return {
        id: task.id,
        text: text(task.text, 1000),
        status: task.status === 'done' ? 'done' : 'open',
        planId: task.planId || null,
        today: task.today === true,
        tabled: task.tabled === true,
        priority: task.priority ?? null,
        estimatedMinutes: task.estimatedMinutes ?? null,
        createdAt: task.createdAt,
        updatedAt: task.updatedAt,
        completedAt: task.completedAt || null,
        associations: (task.associations || []).map(({ type, value }) => ({ type, value: text(value, 200) })),
        sessions: (task.sessions || []).map(({ id, actor, startedAt, endedAt, durationSeconds }) => ({ id, actor, startedAt, endedAt, durationSeconds })),
        activeTimers: task.activeTimers || null
    };
}

function projectPlan(plan) {
    return {
        id: plan.id,
        text: text(plan.text, 1000),
        goalId: plan.goalId || null,
        wantId: plan.wantId || null,
        summary: text(plan.myThinking, 400),
        createdAt: plan.createdAt,
        updatedAt: plan.updatedAt
    };
}

function projectGoal(goal) {
    return { id: goal.id, text: text(goal.text, 1000), targetDate: goal.targetDate || null, achieved: goal.achieved === true,
        createdAt: goal.createdAt, updatedAt: goal.updatedAt };
}

async function workspaceMessage(id) {
    const { storage: backend, workspace } = await readWorkspace();
    const tasks = (workspace.tasks || []).map(projectTask);
    const plans = (workspace.plans || []).map(projectPlan);
    const goals = (workspace.goals || []).map(projectGoal);
    const stamps = [...tasks, ...plans, ...goals].map(record => Date.parse(record.updatedAt)).filter(Number.isFinite);
    return {
        type: 'taskimatic:workspace', id, version: VERSION,
        uses: tasks.length + plans.length + goals.length > 0,
        storage: backend,
        readAt: new Date().toISOString(),
        lastActivityAt: stamps.length ? new Date(Math.max(...stamps)).toISOString() : null,
        counts: { tasks: tasks.length, openTasks: tasks.filter(task => task.status !== 'done').length, plans: plans.length, goals: goals.length },
        tasks, plans, goals
    };
}

async function main() {
    const origin = parentOrigin();
    if (window.parent === window || !isAllowedOrigin(origin)) return; // Stay silent for anyone else.
    const post = message => window.parent.postMessage(message, origin);

    window.addEventListener('message', async event => {
        if (event.source !== window.parent || event.origin !== origin || event.data?.type !== 'taskimatic:get-workspace') return;
        try {
            post(await workspaceMessage(event.data.id));
        } catch (error) {
            post({ type: 'taskimatic:error', id: event.data.id, message: error?.message || String(error) });
        }
    });

    const access = await storageAccessState(origin);
    const grant = document.getElementById('grant');
    if (access === 'needs-gesture') {
        grant.hidden = false;
        grant.addEventListener('click', async () => {
            try {
                await requestAccess();
                grant.hidden = true;
                post({ type: 'taskimatic:ready', version: VERSION, access: 'granted' });
            } catch (error) {
                // Browsers only grant to sites the user has opened directly; the button stays for a retry.
                grant.textContent = 'Retry after opening taskimatic.com';
                post({ type: 'taskimatic:ready', version: VERSION, access: 'denied', reason: error?.message || String(error) });
            }
        });
    }
    post({ type: 'taskimatic:ready', version: VERSION, access });
}

main();
