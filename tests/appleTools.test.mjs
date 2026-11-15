import test from 'node:test';
import assert from 'node:assert/strict';
import { appleTools } from '../js/appleTools.js';
import { createTaskToolRegistry } from '../js/task-tools.js';

function withMockAppleBrowser() {
    const prev = { indexedDB: globalThis.indexedDB, fetch: globalThis.fetch };
    const requests = [];
    const storeData = new Map([
        ['apple_dav_credentials', {
            id: 'apple_dav_credentials',
            creds: {
                appleId: 'user@icloud.com',
                appPassword: 'abcd-efgh-ijkl-mnop',
                proxyUrl: '',
                caldavBase: 'https://caldav.icloud.com',
                carddavBase: 'https://contacts.icloud.com',
                calendarHomeUrl: '',
                addressBookHomeUrl: ''
            }
        }]
    ]);

    globalThis.indexedDB = {
        open() {
            const req = {};
            queueMicrotask(() => {
                req.result = {
                    objectStoreNames: { contains: () => true },
                    close() {},
                    transaction() {
                        const tx = {};
                        return {
                            objectStore() {
                                return {
                                    get(key) {
                                        const getReq = {};
                                        queueMicrotask(() => {
                                            getReq.result = storeData.get(key) || null;
                                            getReq.onsuccess?.();
                                            tx.oncomplete?.();
                                        });
                                        return getReq;
                                    },
                                    put(val) {
                                        storeData.set(val.id, val);
                                        queueMicrotask(() => tx.oncomplete?.());
                                    },
                                    delete(key) {
                                        storeData.delete(key);
                                        queueMicrotask(() => tx.oncomplete?.());
                                    }
                                };
                            },
                            set oncomplete(fn) { tx.oncomplete = fn; },
                            get oncomplete() { return tx.oncomplete; },
                            set onerror(fn) { tx.onerror = fn; },
                            set onabort(fn) { tx.onabort = fn; }
                        };
                    }
                };
                req.onsuccess?.();
            });
            return req;
        }
    };

    globalThis.fetch = async (url, options = {}) => {
        requests.push({ url, method: options.method || 'GET', body: options.body || '' });
        if ((options.method || 'GET') === 'REPORT' && options.body?.includes('VEVENT')) {
            return {
                ok: true,
                status: 207,
                text: async () => `<D:multistatus xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav"><D:response><D:href>/calendars/default/ev1.ics</D:href><D:propstat><D:prop><C:calendar-data>BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:ev1\r\nSUMMARY:iCloud Standup\r\nDTSTART:20261114T170000Z\r\nDTEND:20261114T173000Z\r\nCATEGORIES:9\r\nEND:VEVENT\r\nEND:VCALENDAR</C:calendar-data></D:prop></D:propstat></D:response></D:multistatus>`
            };
        }
        if ((options.method || 'GET') === 'REPORT' && options.body?.includes('VTODO')) {
            return {
                ok: true,
                status: 207,
                text: async () => `<D:multistatus xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav"><D:response><D:href>/calendars/default/t1.ics</D:href><D:propstat><D:prop><C:calendar-data>BEGIN:VCALENDAR\r\nBEGIN:VTODO\r\nUID:t1\r\nSUMMARY:Renew Apple Cert\r\nSTATUS:NEEDS-ACTION\r\nEND:VTODO\r\nEND:VCALENDAR</C:calendar-data></D:prop></D:propstat></D:response></D:multistatus>`
            };
        }
        return { ok: true, status: 201, text: async () => '' };
    };

    return { requests, restore: () => Object.assign(globalThis, prev) };
}

test('appleTools parses CalDAV VEVENTs for Calendar.connect(appleTools)', async () => {
    const { requests, restore } = withMockAppleBrowser();
    try {
        const events = await appleTools.calendar.getDayEvents('2026-11-14');
        assert.equal(events.length, 1);
        assert.equal(events[0].id, 'ev1');
        assert.equal(events[0].summary, 'iCloud Standup');
        assert.equal(events[0].colorId, '9');
        assert.equal(requests[0].method, 'REPORT');
    } finally {
        restore();
    }
});

test('appleTools registers with Taskimatic, finds VTODO tasks, and gates writes behind approval', async () => {
    const { requests, restore } = withMockAppleBrowser();
    let allow = false;
    try {
        const registry = createTaskToolRegistry(async () => ({}));
        const tools = appleTools.registerWith(registry, { confirm: async () => allow });
        assert.equal(tools.length, 20);

        const found = await registry.call('apple_tasks_find', { query: 'apple cert' });
        assert.deepEqual(found.map((t) => t.id), ['t1']);

        await assert.rejects(
            registry.call('apple_tasks_create', { title: 'Blocked Task' }),
            /User rejected/
        );
        assert.equal(requests.length, 1);

        allow = true;
        const created = await registry.call('apple_tasks_create', { title: 'Approved Task' });
        assert.equal(created.title, 'Approved Task');
        assert.equal(requests[1].method, 'PUT');
        assert.ok(requests[1].body.includes('BEGIN:VTODO'));
    } finally {
        restore();
    }
});
