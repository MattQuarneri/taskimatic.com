import test from 'node:test';
import assert from 'node:assert/strict';

test('outbound queue coalesces edits, remembers IDs, retries failures and removes stale Today events', async () => {
    globalThis.localStorage = { getItem: () => null, setItem: () => {} };
    globalThis.document = new EventTarget();
    globalThis.window = new EventTarget();
    globalThis.CustomEvent ??= class extends Event { constructor(type, options) { super(type); this.detail = options?.detail; } };
    const { installTaskSync, setSyncChoice, syncState, drain } = await import('../js/task-sync.js');
    const writes = []; let fail = false;
    const connector = { refreshStatus: async () => ({google: true}), providers: {google: {
        tasks: {
            create: async p => { writes.push(['create', p.title]); return {id: 'remote'}; },
            update: async (id, p) => { if (fail) throw Error('Offline'); writes.push(['update', id, p.title]); }
        },
        calendar: {
            newEvent: async p => { writes.push(['event', p.description]); return {id: 'event'}; },
            deleteEvent: async id => writes.push(['delete', id])
        }
    }}};
    const host = {ready: Promise.resolve(), tasks: [{id:'one', text:'Initial', today:true}]};
    installTaskSync(connector, host);
    await new Promise(resolve => setTimeout(resolve, 0));
    setSyncChoice(null, 'google', 'tasks', true);
    host.tasks[0].text = 'Latest';
    document.dispatchEvent(new Event('taskimatic:change'));
    assert.equal(Object.keys(syncState.pending).length, 1);
    await drain();
    assert.deepEqual(writes, [['create','Latest']]);
    host.tasks[0].text = 'Edited'; fail = true;
    document.dispatchEvent(new Event('taskimatic:change'));
    await drain(); assert.equal(Object.keys(syncState.pending).length, 1);
    fail = false; await drain();
    assert.deepEqual(writes[1], ['update','remote','Edited']);
    setSyncChoice(null,'google','calendar',true);
    setSyncChoice(null,'google','marker',true);
    await drain(); assert.deepEqual(writes[2], ['event','[+@$<]']);
    host.tasks[0].today = false;
    document.dispatchEvent(new Event('taskimatic:change'));
    await drain(); assert.ok(writes.some(w => w[0] === 'delete' && w[1] === 'event'));
});
