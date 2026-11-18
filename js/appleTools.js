/**
 * Standalone Apple iCloud / CalDAV & CardDAV Tools (Calendar, Contacts, Tasks/VTODO)
 * with self-contained IndexedDB App-Specific Password storage, backup export/import,
 * UTCP/JSON-Schema agent tool definitions, and human-in-the-loop approval.
 *
 * Note: Apple's iCloud DAV servers (caldav.icloud.com / contacts.icloud.com) do not send
 * browser CORS headers; pass `proxyUrl` in `appleTools.auth.connect({ appleId, appPassword, proxyUrl })`
 * when running from a browser origin.
 */

import { Calendar } from './calendarUI.js';
import { gTools } from './gTools.js';

const DB_NAME = 'AgentStorage';
const STORE_NAME = 'credentials';
const CREDS_KEY = 'apple_dav_credentials';
const BACKUP_FORMAT = 'taskimatic-apple-dav';

const DEFAULT_CALDAV_BASE = 'https://caldav.icloud.com';
const DEFAULT_CARDDAV_BASE = 'https://contacts.icloud.com';

let idbQueue = Promise.resolve();

function openDB() {
    if (typeof indexedDB === 'undefined') {
        return Promise.reject(new Error('IndexedDB is not available in this environment.'));
    }
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, 1);
        request.onupgradeneeded = (event) => {
            const db = event.target.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                db.createObjectStore(STORE_NAME, { keyPath: 'id' });
            }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

function idbGet(id) {
    return idbQueue.then(async () => {
        const db = await openDB();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readonly');
            const request = tx.objectStore(STORE_NAME).get(id);
            request.onsuccess = () => resolve(request.result || null);
            request.onerror = () => reject(request.error);
            tx.oncomplete = () => db.close();
            tx.onabort = () => db.close();
        });
    });
}

function idbPut(record) {
    const op = idbQueue.then(async () => {
        const db = await openDB();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            tx.objectStore(STORE_NAME).put({ ...record, savedAt: Date.now() });
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error || new Error('IndexedDB write aborted.'));
        }).finally(() => db.close());
    });
    idbQueue = op.catch(() => {});
    return op;
}

function idbDelete(id) {
    const op = idbQueue.then(async () => {
        const db = await openDB();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            tx.objectStore(STORE_NAME).delete(id);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error || new Error('IndexedDB delete aborted.'));
        }).finally(() => db.close());
    });
    idbQueue = op.catch(() => {});
    return op;
}

// --- Auth & Credentials ---
const auth = {
    async getCredentials() {
        const record = await idbGet(CREDS_KEY);
        return record?.creds || null;
    },

    async setCredentials({ appleId, appPassword, proxyUrl = '', caldavBase = DEFAULT_CALDAV_BASE, carddavBase = DEFAULT_CARDDAV_BASE, calendarHomeUrl = '', addressBookHomeUrl = '' } = {}) {
        if (!appleId || !String(appleId).trim()) throw new Error('Apple ID email is required.');
        if (!appPassword || !String(appPassword).trim()) throw new Error('App-Specific Password is required.');
        const creds = {
            appleId: String(appleId).trim(),
            appPassword: String(appPassword).trim(),
            proxyUrl: String(proxyUrl || '').trim().replace(/\/+$/, ''),
            caldavBase: String(caldavBase || DEFAULT_CALDAV_BASE).replace(/\/+$/, ''),
            carddavBase: String(carddavBase || DEFAULT_CARDDAV_BASE).replace(/\/+$/, ''),
            calendarHomeUrl: String(calendarHomeUrl || '').replace(/\/+$/, ''),
            addressBookHomeUrl: String(addressBookHomeUrl || '').replace(/\/+$/, '')
        };
        await idbPut({ id: CREDS_KEY, creds });
        return creds;
    },

    async clearCredentials() {
        await idbDelete(CREDS_KEY);
    },

    async isAuthenticated() {
        const creds = await auth.getCredentials();
        return Boolean(creds?.appleId && creds?.appPassword);
    },

    async getStatus() {
        const authenticated = await auth.isAuthenticated();
        return { authenticated, expired: false };
    },

    async connect({ appleId, appPassword, proxyUrl = '', caldavBase = DEFAULT_CALDAV_BASE, carddavBase = DEFAULT_CARDDAV_BASE } = {}) {
        const creds = await auth.setCredentials({ appleId, appPassword, proxyUrl, caldavBase, carddavBase });
        // Verify credentials with a lightweight PROPFIND
        await fetchDAV(`${creds.caldavBase}/`, {
            method: 'PROPFIND',
            headers: { Depth: '0', 'Content-Type': 'application/xml; charset=utf-8' },
            body: `<?xml version="1.0" encoding="utf-8"?><D:propfind xmlns:D="DAV:"><D:prop><D:current-user-principal/></D:prop></D:propfind>`
        });
        return creds;
    },

    async exportBackup() {
        const creds = await auth.getCredentials();
        if (!creds) throw new Error('No Apple DAV credentials to export.');
        return {
            format: BACKUP_FORMAT,
            version: 1,
            ...creds,
            exportedAt: new Date().toISOString()
        };
    },

    async downloadBackup(filename = 'apple-tools-dav.json') {
        const backup = await auth.exportBackup();
        const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        return backup;
    },

    async importBackup(input) {
        const backup = typeof input === 'string' ? JSON.parse(input) : input;
        if (!backup || backup.format !== BACKUP_FORMAT || !backup.appleId || !backup.appPassword) {
            throw new Error('Please select a valid Apple DAV export JSON file.');
        }
        return auth.setCredentials(backup);
    }
};

// --- WebDAV / CalDAV / CardDAV Transport ---
async function fetchDAV(targetUrl, options = {}) {
    const creds = await auth.getCredentials();
    if (!creds?.appleId || !creds?.appPassword) {
        throw new Error('Not authenticated with Apple iCloud. Call appleTools.auth.connect({ appleId, appPassword }) first.');
    }
    const basic = btoa(`${creds.appleId}:${creds.appPassword}`);
    const url = creds.proxyUrl ? `${creds.proxyUrl}/${targetUrl}` : targetUrl;
    const headers = {
        Authorization: `Basic ${basic}`,
        ...options.headers
    };

    const response = await fetch(url, { ...options, headers });
    if (response.status === 401) {
        throw new Error('Apple iCloud rejected the Apple ID or App-Specific Password (401).');
    }
    const text = await response.text();
    if (!response.ok) {
        throw new Error(`Apple DAV request failed (${response.status}): ${text.slice(0, 160)}`);
    }
    return { status: response.status, headers: response.headers, text };
}

function extractXmlTags(xmlText, tagName) {
    const re = new RegExp(`<(?:[\\w-]+:)?${tagName}[^>]*>([\\s\\S]*?)<\\/(?:[\\w-]+:)?${tagName}>`, 'gi');
    const out = [];
    let m;
    while ((m = re.exec(xmlText)) !== null) out.push(m[1]);
    return out;
}

function extractMultistatusItems(xmlText, dataTagName) {
    const responses = extractXmlTags(xmlText, 'response');
    return responses.map((resp) => {
        const href = extractXmlTags(resp, 'href')[0]?.trim() || '';
        const etag = extractXmlTags(resp, 'getetag')[0]?.replace(/&quot;|"/g, '').trim() || '';
        const displayName = extractXmlTags(resp, 'displayname')[0]?.trim() || '';
        const rawData = extractXmlTags(resp, dataTagName)[0] || '';
        const data = rawData
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&amp;/g, '&')
            .replace(/&#13;/g, '\r');
        return { href, etag, displayName, data };
    });
}

// --- iCalendar (.ics) & vCard (.vcf) Helpers ---
function formatICSDateTime(isoOrDate) {
    const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
    if (Number.isNaN(d.getTime())) throw new Error(`Invalid date: ${isoOrDate}`);
    return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function parseICSDateTime(val) {
    if (!val) return null;
    const clean = val.trim();
    if (/^\d{8}$/.test(clean)) {
        return { date: `${clean.slice(0, 4)}-${clean.slice(4, 6)}-${clean.slice(6, 8)}` };
    }
    const m = clean.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/);
    if (m) {
        const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${m[7] || ''}`;
        return { dateTime: m[7] ? iso : new Date(iso).toISOString() };
    }
    return { dateTime: new Date(clean).toISOString() };
}

function unfoldLines(text) {
    return String(text || '').replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').split(/\r?\n/);
}

function parseICSComponent(icsText, componentType = 'VEVENT') {
    const lines = unfoldLines(icsText);
    const results = [];
    let current = null;
    for (const line of lines) {
        if (line === `BEGIN:${componentType}`) {
            current = {};
        } else if (line === `END:${componentType}` && current) {
            results.push(current);
            current = null;
        } else if (current) {
            const idx = line.indexOf(':');
            if (idx === -1) continue;
            const key = line.slice(0, idx).split(';')[0].toUpperCase();
            const val = line.slice(idx + 1).replace(/\\n/g, '\n').replace(/\\,/g, ',');
            current[key] = val;
        }
    }
    return results;
}

function escapeICS(str) {
    return String(str || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
}

function buildVEventICS({ uid, summary, description, location, start, end, colorId }) {
    const lines = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Taskimatic//appleTools//EN',
        'BEGIN:VEVENT',
        `UID:${uid}`,
        `DTSTAMP:${formatICSDateTime(new Date())}`,
        `SUMMARY:${escapeICS(summary)}`,
        /^\d{4}-\d{2}-\d{2}$/.test(String(start)) ? `DTSTART;VALUE=DATE:${String(start).replace(/-/g, '')}` : `DTSTART:${formatICSDateTime(start)}`,
        /^\d{4}-\d{2}-\d{2}$/.test(String(end)) ? `DTEND;VALUE=DATE:${String(end).replace(/-/g, '')}` : `DTEND:${formatICSDateTime(end)}`
    ];
    if (description) lines.push(`DESCRIPTION:${escapeICS(description)}`);
    if (location) lines.push(`LOCATION:${escapeICS(location)}`);
    if (colorId) lines.push(`CATEGORIES:${escapeICS(colorId)}`);
    lines.push('END:VEVENT', 'END:VCALENDAR');
    return lines.join('\r\n');
}

function buildVTodoICS({ uid, title, notes, due, status = 'NEEDS-ACTION' }) {
    const lines = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Taskimatic//appleTools//EN',
        'BEGIN:VTODO',
        `UID:${uid}`,
        `DTSTAMP:${formatICSDateTime(new Date())}`,
        `SUMMARY:${escapeICS(title)}`,
        `STATUS:${status}`
    ];
    if (notes) lines.push(`DESCRIPTION:${escapeICS(notes)}`);
    if (due) lines.push(`DUE:${formatICSDateTime(due)}`);
    if (status === 'COMPLETED') lines.push(`COMPLETED:${formatICSDateTime(new Date())}`);
    lines.push('END:VTODO', 'END:VCALENDAR');
    return lines.join('\r\n');
}

function parseVCard(vcfText) {
    const lines = unfoldLines(vcfText);
    const contact = { emails: [], phones: [], categories: [] };
    for (const line of lines) {
        const idx = line.indexOf(':');
        if (idx === -1) continue;
        const key = line.slice(0, idx).split(';')[0].toUpperCase();
        const val = line.slice(idx + 1).trim();
        if (key === 'UID') contact.id = val;
        else if (key === 'FN') contact.displayName = val;
        else if (key === 'N') {
            const [familyName = '', givenName = ''] = val.split(';');
            contact.familyName = familyName;
            contact.givenName = givenName;
        } else if (key === 'EMAIL') contact.emails.push(val);
        else if (key === 'TEL') contact.phones.push(val);
        else if (key === 'ORG') contact.organization = val;
        else if (key === 'TITLE') contact.title = val;
        else if (key === 'NOTE') contact.notes = val;
        else if (key === 'CATEGORIES') contact.categories.push(...val.split(',').map((s) => s.trim()).filter(Boolean));
    }
    return contact;
}

function buildVCard({ uid, givenName = '', familyName = '', displayName = '', email, phone, organization, title, notes, categories = [] }) {
    const fn = displayName || `${givenName} ${familyName}`.trim() || email || phone || 'Unnamed';
    const lines = [
        'BEGIN:VCARD',
        'VERSION:3.0',
        `UID:${uid}`,
        `FN:${fn}`,
        `N:${familyName};${givenName};;;`
    ];
    if (email) lines.push(`EMAIL;TYPE=INTERNET:${email}`);
    if (phone) lines.push(`TEL;TYPE=CELL:${phone}`);
    if (organization) lines.push(`ORG:${organization}`);
    if (title) lines.push(`TITLE:${title}`);
    if (notes) lines.push(`NOTE:${notes}`);
    if (categories.length > 0) lines.push(`CATEGORIES:${categories.join(',')}`);
    lines.push('END:VCARD');
    return lines.join('\r\n');
}

function makeUid() {
    return globalThis.crypto?.randomUUID?.() || `apple-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

async function resolveCollectionUrl(type, collectionId) {
    const creds = await auth.getCredentials();
    if (!creds) throw new Error('Not authenticated with Apple iCloud.');
    const base = type === 'carddav' ? creds.carddavBase : creds.caldavBase;
    if (collectionId && collectionId.startsWith('http')) return collectionId.replace(/\/+$/, '');
    const home = type === 'carddav' ? (creds.addressBookHomeUrl || `${base}/carddav`) : (creds.calendarHomeUrl || `${base}/calendars`);
    const slug = !collectionId || collectionId === 'primary' || collectionId === '@default' ? 'default' : encodeURIComponent(collectionId);
    return `${home}/${slug}`;
}

function normalizeVEvent(raw, href = '') {
    return {
        id: raw.UID,
        summary: raw.SUMMARY || '',
        description: raw.DESCRIPTION || '',
        location: raw.LOCATION || '',
        start: parseICSDateTime(raw.DTSTART),
        end: parseICSDateTime(raw.DTEND) || parseICSDateTime(raw.DTSTART),
        colorId: raw.CATEGORIES?.split(',')[0]?.trim() || undefined,
        htmlLink: href,
        raw
    };
}

// --- Apple Calendar (CalDAV VEVENT) ---
const calendar = {
    async getEvents({ start, end, query, calendarId = 'primary' } = {}) {
        const colUrl = await resolveCollectionUrl('caldav', calendarId);
        const rangeXml = start && end
            ? `<C:time-range start="${formatICSDateTime(start)}" end="${formatICSDateTime(end)}"/>`
            : '';
        const body = `<?xml version="1.0" encoding="utf-8"?>
            <C:calendar-query xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">
                <D:prop><D:getetag/><C:calendar-data/></D:prop>
                <C:filter><C:comp-filter name="VCALENDAR"><C:comp-filter name="VEVENT">${rangeXml}</C:comp-filter></C:comp-filter></C:filter>
            </C:calendar-query>`;
        const { text } = await fetchDAV(colUrl, {
            method: 'REPORT',
            headers: { Depth: '1', 'Content-Type': 'application/xml; charset=utf-8' },
            body
        });
        let events = [];
        for (const item of extractMultistatusItems(text, 'calendar-data')) {
            for (const raw of parseICSComponent(item.data, 'VEVENT')) {
                events.push(normalizeVEvent(raw, item.href));
            }
        }
        if (query && String(query).trim()) {
            const q = String(query).trim().toLowerCase();
            events = events.filter((e) => e.summary.toLowerCase().includes(q) || e.description.toLowerCase().includes(q));
        }
        return events;
    },

    async getDayEvents(date = new Date(), options = {}) {
        const d = date instanceof Date ? date : new Date(date);
        const start = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
        const end = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
        return calendar.getEvents({ ...options, start, end });
    },

    async getTodayEvents(options = {}) {
        return calendar.getDayEvents(new Date(), options);
    },

    async getEvent(eventId, calendarId = 'primary') {
        if (!eventId) throw new Error('eventId is required.');
        const colUrl = await resolveCollectionUrl('caldav', calendarId);
        const href = `${colUrl}/${encodeURIComponent(eventId)}.ics`;
        const { text } = await fetchDAV(href, { method: 'GET' });
        const raw = parseICSComponent(text, 'VEVENT')[0];
        if (!raw) throw new Error(`Event ${eventId} not found.`);
        return normalizeVEvent(raw, href);
    },

    async newEvent({ summary, description, location, start, end, colorId, calendarId = 'primary' } = {}) {
        if (!summary) throw new Error('Event summary is required.');
        const uid = makeUid();
        const startDate = start ? new Date(start) : new Date();
        const endDate = end ? new Date(end) : new Date(startDate.getTime() + 60 * 60 * 1000);
        const colUrl = await resolveCollectionUrl('caldav', calendarId);
        const href = `${colUrl}/${encodeURIComponent(uid)}.ics`;
        const ics = buildVEventICS({ uid, summary, description, location, start: /^\d{4}-\d{2}-\d{2}$/.test(String(start)) ? start : startDate, end: /^\d{4}-\d{2}-\d{2}$/.test(String(end)) ? end : endDate, colorId });
        await fetchDAV(href, {
            method: 'PUT',
            headers: { 'Content-Type': 'text/calendar; charset=utf-8' },
            body: ics
        });
        return normalizeVEvent(parseICSComponent(ics, 'VEVENT')[0], href);
    },

    async newScheduledTask({ title, notes, start, end, durationMinutes = 30, colorId, calendarId = 'primary' } = {}) {
        if (!title || !String(title).trim()) throw new Error('Scheduled task title is required.');
        const startDate = start ? new Date(start) : new Date();
        const endDate = end ? new Date(end) : new Date(startDate.getTime() + Number(durationMinutes) * 60 * 1000);
        return calendar.newEvent({ summary: `☐ ${String(title).trim()}`, description: notes, start: startDate, end: endDate, colorId, calendarId });
    },

    async updateEvent(eventId, patch = {}, calendarId = 'primary') {
        if (!eventId) throw new Error('eventId is required.');
        const existing = await calendar.getEvent(eventId, calendarId);
        const merged = {
            uid: eventId,
            summary: patch.summary ?? existing.summary,
            description: patch.description ?? existing.description,
            location: patch.location ?? existing.location,
            start: patch.start ?? existing.start?.dateTime ?? existing.start?.date,
            end: patch.end ?? existing.end?.dateTime ?? existing.end?.date,
            colorId: patch.colorId !== undefined ? patch.colorId : existing.colorId
        };
        const colUrl = await resolveCollectionUrl('caldav', calendarId);
        const href = `${colUrl}/${encodeURIComponent(eventId)}.ics`;
        const ics = buildVEventICS(merged);
        await fetchDAV(href, {
            method: 'PUT',
            headers: { 'Content-Type': 'text/calendar; charset=utf-8' },
            body: ics
        });
        return normalizeVEvent(parseICSComponent(ics, 'VEVENT')[0], href);
    },

    async deleteEvent(eventId, calendarId = 'primary') {
        if (!eventId) throw new Error('eventId is required.');
        const colUrl = await resolveCollectionUrl('caldav', calendarId);
        await fetchDAV(`${colUrl}/${encodeURIComponent(eventId)}.ics`, { method: 'DELETE' });
        return { id: eventId, calendarId, deleted: true };
    },

    async getColors() {
        return {
            event: {
                '1': { background: '#a4bdfc', foreground: '#1d1d1d' },
                '2': { background: '#7ae7bf', foreground: '#1d1d1d' },
                '3': { background: '#dbadff', foreground: '#1d1d1d' },
                '4': { background: '#ff887c', foreground: '#1d1d1d' },
                '5': { background: '#fbd75b', foreground: '#1d1d1d' },
                '6': { background: '#ffb878', foreground: '#1d1d1d' },
                '7': { background: '#46d6db', foreground: '#1d1d1d' },
                '8': { background: '#e1e1e1', foreground: '#1d1d1d' },
                '9': { background: '#5484ed', foreground: '#ffffff' },
                '10': { background: '#51b749', foreground: '#ffffff' },
                '11': { background: '#dc2127', foreground: '#ffffff' }
            }
        };
    },

    getUI(mode = 'day', { date = new Date(), calendarId = 'primary' } = {}) {
        return Calendar.connect(appleTools, { mode, date, calendarId });
    }
};

// --- Apple Contacts (CardDAV VCARD) ---
const contacts = {
    async list({ addressBookId = 'primary' } = {}) {
        const colUrl = await resolveCollectionUrl('carddav', addressBookId);
        const body = `<?xml version="1.0" encoding="utf-8"?>
            <C:addressbook-query xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:carddav">
                <D:prop><D:getetag/><C:address-data/></D:prop>
            </C:addressbook-query>`;
        const { text } = await fetchDAV(colUrl, {
            method: 'REPORT',
            headers: { Depth: '1', 'Content-Type': 'application/xml; charset=utf-8' },
            body
        });
        const connections = extractMultistatusItems(text, 'address-data')
            .filter((it) => it.data)
            .map((it) => ({ ...parseVCard(it.data), href: it.href }));
        return { connections };
    },

    async find(query, options = {}) {
        if (!query || !String(query).trim()) throw new Error('Search query is required.');
        const q = String(query).trim().toLowerCase();
        const { connections } = await contacts.list(options);
        return connections.filter((c) =>
            (c.displayName || '').toLowerCase().includes(q) ||
            c.emails.some((e) => e.toLowerCase().includes(q)) ||
            c.phones.some((p) => p.toLowerCase().includes(q))
        );
    },

    async get(contactId, addressBookId = 'primary') {
        if (!contactId) throw new Error('contactId is required.');
        const colUrl = await resolveCollectionUrl('carddav', addressBookId);
        const { text } = await fetchDAV(`${colUrl}/${encodeURIComponent(contactId)}.vcf`, { method: 'GET' });
        return parseVCard(text);
    },

    async create(input = {}, addressBookId = 'primary') {
        const uid = makeUid();
        const colUrl = await resolveCollectionUrl('carddav', addressBookId);
        const vcf = buildVCard({ ...input, uid });
        await fetchDAV(`${colUrl}/${encodeURIComponent(uid)}.vcf`, {
            method: 'PUT',
            headers: { 'Content-Type': 'text/vcard; charset=utf-8' },
            body: vcf
        });
        return parseVCard(vcf);
    },

    async update(contactId, patch = {}, addressBookId = 'primary') {
        const existing = await contacts.get(contactId, addressBookId);
        const merged = {
            uid: contactId,
            givenName: patch.givenName ?? existing.givenName,
            familyName: patch.familyName ?? existing.familyName,
            displayName: patch.displayName ?? existing.displayName,
            email: patch.email ?? existing.emails[0],
            phone: patch.phone ?? existing.phones[0],
            organization: patch.organization ?? existing.organization,
            title: patch.title ?? existing.title,
            notes: patch.notes ?? existing.notes,
            categories: patch.categories ?? existing.categories
        };
        const colUrl = await resolveCollectionUrl('carddav', addressBookId);
        const vcf = buildVCard(merged);
        await fetchDAV(`${colUrl}/${encodeURIComponent(contactId)}.vcf`, {
            method: 'PUT',
            headers: { 'Content-Type': 'text/vcard; charset=utf-8' },
            body: vcf
        });
        return parseVCard(vcf);
    },

    async delete(contactId, addressBookId = 'primary') {
        if (!contactId) throw new Error('contactId is required.');
        const colUrl = await resolveCollectionUrl('carddav', addressBookId);
        await fetchDAV(`${colUrl}/${encodeURIComponent(contactId)}.vcf`, { method: 'DELETE' });
        return { id: contactId, deleted: true };
    },

    async listLabels(options = {}) {
        const { connections } = await contacts.list(options);
        const set = new Set();
        for (const c of connections) for (const cat of c.categories) set.add(cat);
        return [...set].map((name) => ({ name }));
    },

    async addLabel(labelName, contactId, addressBookId = 'primary') {
        const existing = await contacts.get(contactId, addressBookId);
        const categories = [...new Set([...existing.categories, labelName])];
        return contacts.update(contactId, { categories }, addressBookId);
    },

    async removeLabel(labelName, contactId, addressBookId = 'primary') {
        const existing = await contacts.get(contactId, addressBookId);
        const categories = existing.categories.filter((c) => c !== labelName);
        return contacts.update(contactId, { categories }, addressBookId);
    }
};

// --- Apple Tasks / Reminders (CalDAV VTODO) ---
const tasks = {
    async listLists() {
        const creds = await auth.getCredentials();
        if (!creds) throw new Error('Not authenticated with Apple iCloud.');
        const home = creds.calendarHomeUrl || `${creds.caldavBase}/calendars`;
        const { text } = await fetchDAV(home, {
            method: 'PROPFIND',
            headers: { Depth: '1', 'Content-Type': 'application/xml; charset=utf-8' },
            body: `<?xml version="1.0" encoding="utf-8"?><D:propfind xmlns:D="DAV:"><D:prop><D:displayname/></D:prop></D:propfind>`
        });
        return extractMultistatusItems(text, 'displayname').map((it) => ({ id: it.href, title: it.displayName || it.href }));
    },

    async list(taskListId = '@default') {
        const colUrl = await resolveCollectionUrl('caldav', taskListId);
        const body = `<?xml version="1.0" encoding="utf-8"?>
            <C:calendar-query xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">
                <D:prop><D:getetag/><C:calendar-data/></D:prop>
                <C:filter><C:comp-filter name="VCALENDAR"><C:comp-filter name="VTODO"/></C:comp-filter></C:filter>
            </C:calendar-query>`;
        const { text } = await fetchDAV(colUrl, {
            method: 'REPORT',
            headers: { Depth: '1', 'Content-Type': 'application/xml; charset=utf-8' },
            body
        });
        const items = [];
        for (const entry of extractMultistatusItems(text, 'calendar-data')) {
            for (const raw of parseICSComponent(entry.data, 'VTODO')) {
                items.push({
                    id: raw.UID,
                    title: raw.SUMMARY || '',
                    notes: raw.DESCRIPTION || '',
                    status: raw.STATUS === 'COMPLETED' ? 'completed' : 'needsAction',
                    due: raw.DUE ? parseICSDateTime(raw.DUE) : null
                });
            }
        }
        return items;
    },

    async find(query, taskListId = '@default') {
        const words = String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
        if (words.length === 0) throw new Error('Search query is required.');
        const items = await tasks.list(taskListId);
        return items.filter((item) => words.every((w) => (item.title || '').toLowerCase().includes(w)));
    },

    async get(taskId, taskListId = '@default') {
        if (!taskId) throw new Error('taskId is required.');
        const colUrl = await resolveCollectionUrl('caldav', taskListId);
        const { text } = await fetchDAV(`${colUrl}/${encodeURIComponent(taskId)}.ics`, { method: 'GET' });
        const raw = parseICSComponent(text, 'VTODO')[0];
        if (!raw) throw new Error(`Task ${taskId} not found.`);
        return { id: raw.UID, title: raw.SUMMARY || '', notes: raw.DESCRIPTION || '', status: raw.STATUS === 'COMPLETED' ? 'completed' : 'needsAction' };
    },

    async create({ title, notes, due } = {}, taskListId = '@default') {
        if (!title || !String(title).trim()) throw new Error('Task title is required.');
        const uid = makeUid();
        const colUrl = await resolveCollectionUrl('caldav', taskListId);
        const ics = buildVTodoICS({ uid, title: String(title).trim(), notes, due });
        await fetchDAV(`${colUrl}/${encodeURIComponent(uid)}.ics`, {
            method: 'PUT',
            headers: { 'Content-Type': 'text/calendar; charset=utf-8' },
            body: ics
        });
        return { id: uid, title: String(title).trim(), notes: notes || '', status: 'needsAction' };
    },

    async update(taskId, patch = {}, taskListId = '@default') {
        const existing = await tasks.get(taskId, taskListId);
        const status = patch.status === 'completed' ? 'COMPLETED' : 'NEEDS-ACTION';
        const colUrl = await resolveCollectionUrl('caldav', taskListId);
        const ics = buildVTodoICS({
            uid: taskId,
            title: patch.title ?? existing.title,
            notes: patch.notes ?? existing.notes,
            due: patch.due,
            status
        });
        await fetchDAV(`${colUrl}/${encodeURIComponent(taskId)}.ics`, {
            method: 'PUT',
            headers: { 'Content-Type': 'text/calendar; charset=utf-8' },
            body: ics
        });
        return { id: taskId, title: patch.title ?? existing.title, status: status === 'COMPLETED' ? 'completed' : 'needsAction' };
    },

    async complete(taskId, taskListId = '@default') {
        return tasks.update(taskId, { status: 'completed' }, taskListId);
    },

    async delete(taskId, taskListId = '@default') {
        if (!taskId) throw new Error('taskId is required.');
        const colUrl = await resolveCollectionUrl('caldav', taskListId);
        await fetchDAV(`${colUrl}/${encodeURIComponent(taskId)}.ics`, { method: 'DELETE' });
        return { id: taskId, taskListId, deleted: true };
    }
};

// --- UTCP / Agent Tool Definitions ---
const obj = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const str = { type: 'string' };
const reqStr = { type: 'string', minLength: 1 };

const TOOL_SPECS = [
    { name: 'apple_calendar_get_events', description: 'Get Apple Calendar events for a date range.', readOnly: true, parameters: obj({ start: str, end: str, query: str, calendarId: str }), run: (a) => calendar.getEvents(a) },
    { name: 'apple_calendar_get_day_events', description: 'Get Apple Calendar events for a specific day.', readOnly: true, parameters: obj({ date: str, calendarId: str }), run: (a) => calendar.getDayEvents(a.date || new Date(), { calendarId: a.calendarId || 'primary' }) },
    { name: 'apple_calendar_new_event', description: 'Create an Apple Calendar event. Requires user approval.', readOnly: false, requiresApproval: true, actionType: 'create', summarize: (a) => `Create Apple event "${a.summary}".`, parameters: obj({ summary: reqStr, description: str, location: str, start: str, end: str, colorId: str, calendarId: str }, ['summary']), run: (a) => calendar.newEvent(a) },
    { name: 'apple_calendar_update_event', description: 'Update an Apple Calendar event. Requires user approval.', readOnly: false, requiresApproval: true, actionType: 'update', summarize: (a) => `Update Apple event "${a.eventId}".`, parameters: obj({ eventId: reqStr, calendarId: str, patch: obj({ summary: str, description: str, location: str, start: str, end: str, colorId: str }) }, ['eventId', 'patch']), run: (a) => calendar.updateEvent(a.eventId, a.patch, a.calendarId || 'primary') },
    { name: 'apple_calendar_delete_event', description: 'Delete an Apple Calendar event. Requires user approval.', readOnly: false, requiresApproval: true, actionType: 'delete', summarize: (a) => `Delete Apple event "${a.eventId}".`, parameters: obj({ eventId: reqStr, calendarId: str }, ['eventId']), run: (a) => calendar.deleteEvent(a.eventId, a.calendarId || 'primary') },

    { name: 'apple_contacts_find', description: 'Search Apple Contacts.', readOnly: true, parameters: obj({ query: reqStr }, ['query']), run: (a) => contacts.find(a.query) },
    { name: 'apple_contacts_list', description: 'List Apple Contacts.', readOnly: true, parameters: obj(), run: () => contacts.list() },
    { name: 'apple_contacts_create', description: 'Create an Apple Contact.', readOnly: false, requiresApproval: false, actionType: 'create', parameters: obj({ givenName: str, familyName: str, displayName: str, email: str, phone: str, organization: str, title: str, notes: str }), run: (a) => contacts.create(a) },
    { name: 'apple_contacts_update', description: 'Update an Apple Contact. Requires user approval.', readOnly: false, requiresApproval: true, actionType: 'update', summarize: (a) => `Update Apple contact "${a.contactId}".`, parameters: obj({ contactId: reqStr, patch: obj({ givenName: str, familyName: str, displayName: str, email: str, phone: str, organization: str, title: str, notes: str }) }, ['contactId', 'patch']), run: (a) => contacts.update(a.contactId, a.patch) },
    { name: 'apple_contacts_delete', description: 'Delete an Apple Contact. Requires user approval.', readOnly: false, requiresApproval: true, actionType: 'delete', summarize: (a) => `Delete Apple contact "${a.contactId}".`, parameters: obj({ contactId: reqStr }, ['contactId']), run: (a) => contacts.delete(a.contactId) },
    { name: 'apple_contacts_get_labels', description: 'Get Apple Contact categories/labels.', readOnly: true, parameters: obj(), run: () => contacts.listLabels() },
    { name: 'apple_contacts_add_label', description: 'Attach a label to an Apple Contact.', readOnly: false, requiresApproval: false, actionType: 'update', parameters: obj({ labelName: reqStr, contactId: reqStr }, ['labelName', 'contactId']), run: (a) => contacts.addLabel(a.labelName, a.contactId) },
    { name: 'apple_contacts_remove_label', description: 'Remove a label from an Apple Contact. Requires user approval.', readOnly: false, requiresApproval: true, actionType: 'update', summarize: (a) => `Remove label "${a.labelName}" from contact "${a.contactId}".`, parameters: obj({ labelName: reqStr, contactId: reqStr }, ['labelName', 'contactId']), run: (a) => contacts.removeLabel(a.labelName, a.contactId) },

    { name: 'apple_tasks_list_lists', description: 'List Apple CalDAV task/reminder lists.', readOnly: true, parameters: obj(), run: () => tasks.listLists() },
    { name: 'apple_tasks_list', description: 'List Apple CalDAV VTODO tasks.', readOnly: true, parameters: obj({ taskListId: str }), run: (a) => tasks.list(a.taskListId || '@default') },
    { name: 'apple_tasks_find', description: 'Find Apple VTODO tasks whose titles contain all submitted words.', readOnly: true, parameters: obj({ query: reqStr, taskListId: str }, ['query']), run: (a) => tasks.find(a.query, a.taskListId || '@default') },
    { name: 'apple_tasks_create', description: 'Create an Apple VTODO task. Requires user approval.', readOnly: false, requiresApproval: true, actionType: 'create', summarize: (a) => `Create Apple task "${a.title}".`, parameters: obj({ title: reqStr, notes: str, due: str, taskListId: str }, ['title']), run: (a) => tasks.create(a, a.taskListId || '@default') },
    { name: 'apple_tasks_update', description: 'Update an Apple VTODO task. Requires user approval.', readOnly: false, requiresApproval: true, actionType: 'update', summarize: (a) => `Update Apple task "${a.taskId}".`, parameters: obj({ taskId: reqStr, taskListId: str, patch: obj({ title: str, notes: str, due: { type: ['string', 'null'] }, status: { enum: ['needsAction', 'completed'] } }) }, ['taskId', 'patch']), run: (a) => tasks.update(a.taskId, a.patch, a.taskListId || '@default') },
    { name: 'apple_tasks_complete', description: 'Mark an Apple VTODO task completed. Requires user approval.', readOnly: false, requiresApproval: true, actionType: 'update', summarize: (a) => `Complete Apple task "${a.taskId}".`, parameters: obj({ taskId: reqStr, taskListId: str }, ['taskId']), run: (a) => tasks.complete(a.taskId, a.taskListId || '@default') },
    { name: 'apple_tasks_delete', description: 'Delete an Apple VTODO task. Requires user approval.', readOnly: false, requiresApproval: true, actionType: 'delete', summarize: (a) => `Delete Apple task "${a.taskId}".`, parameters: obj({ taskId: reqStr, taskListId: str }, ['taskId']), run: (a) => tasks.delete(a.taskId, a.taskListId || '@default') }
];

function getAgentTools({ requireApproval = true, batchWindowMs = 2000, confirm, promptBatch, onBeforeExecute, onAfterExecute } = {}) {
    const requestApproval = confirm || gTools.createBatchApprover({
        windowMs: batchWindowMs,
        promptBatch: promptBatch || gTools.confirmBatch
    });

    return TOOL_SPECS.map((spec) => {
        const destructive = spec.actionType === 'delete';
        const needsApproval = spec.requiresApproval ?? !spec.readOnly;
        const execute = async (args = {}) => {
            if (needsApproval && requireApproval) {
                const approved = await requestApproval({
                    toolName: spec.name,
                    title: destructive ? 'Confirm Deletion' : 'Approve Apple Action',
                    summary: spec.summarize ? spec.summarize(args) : spec.description,
                    actionType: spec.actionType || 'update',
                    details: args
                });
                if (!approved) throw new Error(`User rejected ${spec.name}.`);
            }
            onBeforeExecute?.(spec.name, args);
            const result = await spec.run(args);
            onAfterExecute?.(spec.name, args, result);
            return result;
        };

        return {
            name: spec.name,
            description: spec.description,
            parameters: spec.parameters,
            inputSchema: spec.parameters,
            signature: spec.parameters,
            annotations: { readOnly: spec.readOnly, destructive, requiresApproval: needsApproval },
            effect: spec.readOnly ? 'none' : 'unsafe',
            execute,
            handler: execute
        };
    });
}

function registerWith(registry, options = {}) {
    if (!registry || typeof registry.register !== 'function') {
        throw new TypeError('Expected a tool registry with a register(definition, execute) method.');
    }
    const existing = new Set((registry.list?.() || []).map((t) => t.name));
    const tools = getAgentTools(options);
    for (const tool of tools) {
        if (existing.has(tool.name)) continue;
        registry.register({
            name: tool.name,
            description: tool.description,
            parameters: tool.parameters,
            annotations: tool.annotations
        }, tool.execute);
    }
    return tools;
}

export const appleTools = Object.freeze({
    auth,
    calendar,
    contacts,
    tasks,
    fetchDAV,
    getAgentTools,
    registerWith
});

if (typeof globalThis !== 'undefined') {
    globalThis.appleTools = appleTools;
}

export default appleTools;
