/**
 * TaskTimeConnector (<task-time-connector>), plus mockup <tasks-ui> and <contacts-ui>
 * Web Components for connecting Google, Microsoft, and Apple accounts and
 * contributing events to one persistent calendar, with Tasks and Contacts in an account modal.
 */

import { Calendar, createLocalCalendarProvider } from './calendarUI.js';

const APPLE_MANAGE_URL = 'https://account.apple.com/account/manage';
const MICROSOFT_PORTAL_URL = 'https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade';

// This file contains public application configuration, never OAuth secrets or passwords.
async function loadAuthIDs() {
    try {
        const response = await fetch(new URL('../authIDs.json', import.meta.url), { cache: 'no-store' });
        if (!response.ok) return {};
        const config = await response.json();
        return config && typeof config === 'object' && !Array.isArray(config) ? config : {};
    } catch {
        return {};
    }
}

const configValue = value => typeof value === 'string' ? value.trim() : '';

const PLATFORM_META = {
    google: {
        id: 'google',
        name: 'Google',
        accent: '#2563eb',
        badgeBg: '#eff6ff',
        badgeText: '#1d4ed8'
    },
    microsoft: {
        id: 'microsoft',
        name: 'Microsoft',
        accent: '#0f766e',
        badgeBg: '#f0fdfa',
        badgeText: '#0f766e'
    },
    apple: {
        id: 'apple',
        name: 'Apple',
        accent: '#111827',
        badgeBg: '#f3f4f6',
        badgeText: '#111827'
    }
};

function attachDialogLightDismissFallback(dialog) {
    if (!dialog || ('closedBy' in HTMLDialogElement.prototype)) return;
    dialog.addEventListener('click', (event) => {
        if (event.target !== dialog) return;
        const rect = dialog.getBoundingClientRect();
        const isInside = (
            rect.top <= event.clientY &&
            event.clientY <= rect.top + rect.height &&
            rect.left <= event.clientX &&
            event.clientX <= rect.left + rect.width
        );
        if (!isInside) dialog.close();
    });
}

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

/**
 * Mockup Tasks Web Component (<tasks-ui>).
 * Connects to any tools provider exposing `tasks.listLists()` / `tasks.list()` / `tasks.create()` / `tasks.complete()`.
 */
export class TasksUIElement extends HTMLElement {
    constructor() {
        super();
        this.attachShadow({ mode: 'open' });
        this._tools = null;
        this._platform = 'Tasks';
        this._items = [];
        this._loading = false;
        this._error = '';
    }

    set tools(val) {
        this._tools = val;
        this.refresh();
    }

    get tools() {
        return this._tools;
    }

    set platform(val) {
        this._platform = val || 'Tasks';
    }

    connectedCallback() {
        this.render();
        if (this._tools) this.refresh();
    }

    async refresh() {
        if (!this._tools?.tasks) return;
        this._loading = true;
        this._error = '';
        this.render();
        try {
            const lists = await this._tools.tasks.listLists?.().catch(() => []) || [];
            const listId = lists[0]?.id || '@default';
            const items = await this._tools.tasks.list(listId);
            this._items = Array.isArray(items) ? items : [];
        } catch (err) {
            this._error = err?.message || 'Unable to load tasks.';
            this._items = [
                { id: 'mock-1', title: 'Review weekly schedule (mockup)', status: 'needsAction', due: new Date().toISOString().slice(0, 10) },
                { id: 'mock-2', title: 'Follow up with team (mockup)', status: 'completed' }
            ];
        } finally {
            this._loading = false;
            this.render();
        }
    }

    async _addTask(title) {
        if (!title.trim()) return;
        if (this._tools?.tasks?.create) {
            try {
                await this._tools.tasks.create({ title: title.trim() });
                await this.refresh();
                return;
            } catch (err) {
                this._error = err?.message || 'Failed to create task.';
            }
        }
        this._items = [{ id: `mock-${Date.now()}`, title: title.trim(), status: 'needsAction' }, ...this._items];
        this.render();
    }

    async _toggleTask(taskId) {
        const target = this._items.find((t) => t.id === taskId);
        if (!target) return;
        const isDone = target.status === 'completed' || target.completed === true;
        if (!isDone && this._tools?.tasks?.complete) {
            try {
                await this._tools.tasks.complete(taskId);
                await this.refresh();
                return;
            } catch {
                // Fall back to local mockup toggle
            }
        }
        target.status = isDone ? 'needsAction' : 'completed';
        target.completed = !isDone;
        this.render();
    }

    render() {
        const rows = this._items.map((item) => {
            const done = item.status === 'completed' || item.completed === true;
            const dueText = item.due ? `<span class="due">${escapeHtml(String(item.due).slice(0, 10))}</span>` : '';
            return `
                <li class="item ${done ? 'done' : ''}">
                    <label>
                        <input type="checkbox" data-task-id="${escapeHtml(item.id)}" ${done ? 'checked' : ''}>
                        <span class="title">${escapeHtml(item.title || '(Untitled task)')}</span>
                    </label>
                    ${dueText}
                </li>
            `;
        }).join('');

        this.shadowRoot.innerHTML = `
            <style>
                :host { display: block; font-family: Inter, system-ui, -apple-system, sans-serif; color: #111827; }
                .card { border: 1px solid #e5e7eb; border-radius: 10px; background: #fff; padding: 14px; }
                .header { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 12px; }
                .header h3 { margin: 0; font-size: 14px; font-weight: 600; }
                .badge { font-size: 11px; padding: 2px 8px; border-radius: 999px; background: #fef3c7; color: #92400e; font-weight: 500; }
                .add-row { display: flex; gap: 8px; margin-bottom: 12px; }
                input[type="text"] { flex: 1; padding: 7px 10px; border: 1px solid #d1d5db; border-radius: 6px; font-size: 13px; }
                button { padding: 7px 12px; border: 1px solid #d1d5db; border-radius: 6px; background: #f9fafb; font-size: 13px; font-weight: 500; cursor: pointer; }
                button.primary { background: #2563eb; border-color: #2563eb; color: #fff; }
                .list { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; max-height: 280px; overflow: auto; }
                .item { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 10px; border: 1px solid #f3f4f6; border-radius: 8px; background: #f9fafb; }
                .item label { display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 13px; flex: 1; }
                .item.done .title { text-decoration: line-through; color: #9ca3af; }
                .due { font-size: 11px; color: #6b7280; }
                .note { font-size: 12px; color: #b45309; background: #fffbeb; border: 1px solid #fde68a; border-radius: 6px; padding: 6px 10px; margin-bottom: 10px; }
                .empty { font-size: 13px; color: #6b7280; padding: 18px 0; text-align: center; }
            </style>
            <div class="card">
                <div class="header">
                    <h3>${escapeHtml(this._platform)} Tasks</h3>
                    <span class="badge">Mockup UI</span>
                </div>
                ${this._error ? `<div class="note">${escapeHtml(this._error)}</div>` : ''}
                <form class="add-row">
                    <input type="text" id="newTaskInput" placeholder="Add a task..." aria-label="New task title">
                    <button type="submit" class="primary">Add</button>
                    <button type="button" id="refreshBtn">${this._loading ? 'Loading...' : 'Refresh'}</button>
                </form>
                ${this._items.length ? `<ul class="list">${rows}</ul>` : `<div class="empty">${this._loading ? 'Loading tasks...' : 'No tasks found.'}</div>`}
            </div>
        `;

        this.shadowRoot.querySelector('form')?.addEventListener('submit', (e) => {
            e.preventDefault();
            const input = this.shadowRoot.getElementById('newTaskInput');
            this._addTask(input?.value || '');
        });
        this.shadowRoot.getElementById('refreshBtn')?.addEventListener('click', () => this.refresh());
        this.shadowRoot.querySelectorAll('input[data-task-id]').forEach((cb) => {
            cb.addEventListener('change', () => this._toggleTask(cb.getAttribute('data-task-id')));
        });
    }
}

if (typeof customElements !== 'undefined' && !customElements.get('tasks-ui')) {
    customElements.define('tasks-ui', TasksUIElement);
}

export const TasksUI = {
    connect(tools, { platform = 'Tasks' } = {}) {
        const el = document.createElement('tasks-ui');
        el.platform = platform;
        el.tools = tools;
        return el;
    }
};

const HIDDEN_GOOGLE_GROUPS = new Set([
    'contactGroups/all',
    'contactGroups/chatBuddies',
    'contactGroups/blocked'
]);

function getContactId(c) {
    if (!c) return '';
    return c.resourceName || c.id || c.uid || c._tempId || c.displayName || c.names?.[0]?.displayName || '';
}

function normalizeContact(c) {
    const name = c.displayName
        || c.names?.[0]?.displayName
        || [c.givenName || c.names?.[0]?.givenName, c.surname || c.familyName || c.names?.[0]?.familyName].filter(Boolean).join(' ')
        || c.fn
        || '(No name)';

    const emails = [];
    if (Array.isArray(c.emailAddresses)) {
        for (const e of c.emailAddresses) {
            const value = typeof e === 'string' ? e : (e?.value || e?.address);
            if (value) emails.push({ value, type: e?.type || e?.name || '' });
        }
    } else if (Array.isArray(c.emails)) {
        for (const e of c.emails) {
            const value = typeof e === 'string' ? e : (e?.value || e?.address);
            if (value) emails.push({ value, type: e?.type || '' });
        }
    } else if (c.email) {
        emails.push({ value: c.email, type: '' });
    }

    const phones = [];
    if (Array.isArray(c.phoneNumbers)) {
        for (const p of c.phoneNumbers) {
            const value = typeof p === 'string' ? p : p?.value;
            if (value) phones.push({ value, type: p?.type || '' });
        }
    } else if (Array.isArray(c.phones)) {
        for (const p of c.phones) {
            const value = typeof p === 'string' ? p : p?.value;
            if (value) phones.push({ value, type: p?.type || '' });
        }
    } else {
        if (c.mobilePhone) phones.push({ value: c.mobilePhone, type: 'mobile' });
        if (Array.isArray(c.businessPhones)) {
            for (const p of c.businessPhones) if (p) phones.push({ value: p, type: 'work' });
        }
        if (Array.isArray(c.homePhones)) {
            for (const p of c.homePhones) if (p) phones.push({ value: p, type: 'home' });
        }
        if (c.phone && phones.length === 0) phones.push({ value: c.phone, type: '' });
    }

    const org = c.organizations?.[0]?.name || c.companyName || c.org || '';
    const title = c.organizations?.[0]?.title || c.jobTitle || c.title || '';
    const notes = c.biographies?.[0]?.value || c.personalNotes || c.notes || '';

    const addresses = [];
    if (Array.isArray(c.addresses)) {
        for (const a of c.addresses) {
            const formatted = a?.formattedValue || [a?.streetAddress, a?.city, a?.region, a?.postalCode, a?.country].filter(Boolean).join(', ');
            if (formatted) addresses.push({ value: formatted, type: a?.type || '' });
        }
    }
    for (const [key, type] of [['homeAddress', 'home'], ['businessAddress', 'work'], ['otherAddress', 'other']]) {
        const a = c[key];
        if (a && typeof a === 'object') {
            const formatted = [a.street, a.city, a.state, a.postalCode, a.countryOrRegion].filter(Boolean).join(', ');
            if (formatted) addresses.push({ value: formatted, type });
        }
    }

    const labelIds = [];
    if (Array.isArray(c.memberships)) {
        for (const m of c.memberships) {
            const gId = m?.contactGroupMembership?.contactGroupResourceName;
            if (gId) labelIds.push(gId);
        }
    }
    if (Array.isArray(c.categories)) {
        for (const cat of c.categories) {
            if (cat) labelIds.push(cat);
        }
    }

    return {
        id: getContactId(c),
        name,
        emails,
        phones,
        primaryEmail: emails[0]?.value || '',
        primaryPhone: phones[0]?.value || '',
        org,
        title,
        addresses,
        notes,
        labelIds,
        raw: c
    };
}

function normalizeLabels(rawLabels) {
    if (!Array.isArray(rawLabels)) return [];
    const result = [];
    for (const g of rawLabels) {
        if (!g) continue;
        const id = g.resourceName || g.id || g.displayName || g.name;
        const name = g.formattedName || g.displayName || g.name;
        if (!id || !name) continue;
        if (HIDDEN_GOOGLE_GROUPS.has(id)) continue;
        if (g.groupType === 'SYSTEM_CONTACT_GROUP' && g.memberCount === 0) continue;
        result.push({ id, name, deletable: g.groupType !== 'SYSTEM_CONTACT_GROUP' });
    }
    return result;
}

/**
 * Contacts Web Component (<contacts-ui>).
 * Connects to any tools provider exposing `contacts.list()` / `contacts.create()` / `contacts.listLabels()`.
 */
export class ContactsUIElement extends HTMLElement {
    constructor() {
        super();
        this.attachShadow({ mode: 'open' });
        this._tools = null;
        this._platform = 'Contacts';
        this._contacts = [];
        this._labels = [];
        this._selectedLabelId = null;
        this._selectedContactId = null;
        this._query = '';
        this._draft = null;
        this._savingDraft = false;
        this._editing = false;
        this._savingEdit = false;
        this._loading = false;
        this._error = '';
        this._shellRendered = false;
    }

    set tools(val) {
        this._tools = val;
        this.refresh();
    }

    get tools() {
        return this._tools;
    }

    set platform(val) {
        this._platform = val || 'Contacts';
        if (this._shellRendered) {
            const h3 = this.shadowRoot.querySelector('.header h3');
            if (h3) h3.textContent = `${this._platform} Contacts`;
        }
    }

    connectedCallback() {
        this.render();
        if (this._tools) this.refresh();
    }

    async refresh() {
        if (!this._tools?.contacts) return;
        this._loading = true;
        this._error = '';
        this._renderBody();
        try {
            const listPromise = this._tools.contacts.list({
                pageSize: 100,
                top: 100,
                personFields: 'names,emailAddresses,phoneNumbers,organizations,memberships,biographies,addresses'
            });
            const labelsPromise = typeof this._tools.contacts.listLabels === 'function'
                ? this._tools.contacts.listLabels().catch(() => [])
                : Promise.resolve([]);

            const [res, rawLabels] = await Promise.all([listPromise, labelsPromise]);
            this._contacts = Array.isArray(res) ? res : (res?.connections || res?.contacts || []);
            this._labels = normalizeLabels(rawLabels);
        } catch (err) {
            this._error = err?.message || 'Unable to load contacts.';
            this._contacts = [];
            this._labels = [];
        } finally {
            this._loading = false;
            this._renderBody();
        }
    }

    _filteredContacts() {
        const q = this._query.trim().toLowerCase();
        const labelId = this._selectedLabelId;
        const selectedLabelName = labelId
            ? (this._labels.find((l) => l.id === labelId)?.name || '')
            : '';

        return this._contacts
            .map(normalizeContact)
            .filter((c) => {
                if (labelId) {
                    const hasLabel = c.labelIds.includes(labelId) || (selectedLabelName && c.labelIds.includes(selectedLabelName));
                    if (!hasLabel) return false;
                }
                if (!q) return true;
                const haystack = [
                    c.name,
                    c.org,
                    c.title,
                    c.notes,
                    ...c.emails.map((e) => e.value),
                    ...c.phones.map((p) => p.value)
                ].join(' ').toLowerCase();
                return haystack.includes(q);
            });
    }

    _startNewContact() {
        const initialName = (this.shadowRoot?.getElementById('contactSearchInput')?.value ?? this._query).trim();
        this._draft = { name: initialName, phone: '', email: '' };
        this._error = '';
        this._renderBody();
        const nameInput = this.shadowRoot.getElementById('newContactName');
        if (nameInput) {
            nameInput.focus();
            if (typeof nameInput.setSelectionRange === 'function') {
                const len = (nameInput.value ?? initialName).length;
                nameInput.setSelectionRange(len, len);
            }
        }
    }

    _handleSearchEnter() {
        const matches = this._filteredContacts();
        if (matches.length === 0) {
            this._startNewContact();
        } else {
            this._selectedContactId = matches[0].id;
            this._editing = false;
            this._renderBody();
        }
    }

    _cancelNewContact() {
        this._draft = null;
        this._savingDraft = false;
        this._renderBody();
    }

    async _saveNewContact() {
        if (!this._draft || this._savingDraft) return;
        const nameInput = this.shadowRoot.getElementById('newContactName');
        const phoneInput = this.shadowRoot.getElementById('newContactPhone');
        const emailInput = this.shadowRoot.getElementById('newContactEmail');

        const displayName = (nameInput?.value ?? this._draft.name).trim();
        const phone = (phoneInput?.value ?? this._draft.phone).trim();
        const email = (emailInput?.value ?? this._draft.email).trim();

        this._draft = { name: displayName, phone, email };

        if (!displayName && !phone && !email) {
            this._error = 'Enter a name, phone number, or email to save the contact.';
            this._renderBody();
            this.shadowRoot.getElementById('newContactName')?.focus();
            return;
        }
        if (!this._tools?.contacts?.create) {
            this._error = 'Creating contacts is not supported by this provider.';
            this._renderBody();
            return;
        }

        this._savingDraft = true;
        this._error = '';
        this._renderBody();
        try {
            const payload = {};
            if (displayName) payload.displayName = displayName;
            if (phone) payload.phone = phone;
            if (email) payload.email = email;
            const created = await this._tools.contacts.create(payload);
            const record = created && typeof created === 'object' ? created : payload;
            if (!record.displayName && displayName) record.displayName = displayName;
            this._contacts.unshift(record);
            this._selectedContactId = getContactId(record);
            this._editing = false;
            this._draft = null;
        } catch (err) {
            this._error = err?.message || 'Failed to create contact.';
        } finally {
            this._savingDraft = false;
            this._renderBody();
        }
    }

    async _saveEditedContact(selected) {
        if (!selected || this._savingEdit) return;
        const root = this.shadowRoot;
        const displayName = root.getElementById('editContactName')?.value.trim() || '';
        const title = root.getElementById('editContactTitle')?.value.trim() || '';
        const organization = root.getElementById('editContactOrg')?.value.trim() || '';
        const phonesRaw = root.getElementById('editContactPhones')?.value || '';
        const emailsRaw = root.getElementById('editContactEmails')?.value || '';
        const notes = root.getElementById('editContactNotes')?.value ?? '';
        const newLabelsRaw = root.getElementById('editContactNewLabel')?.value || '';

        const phones = phonesRaw.split(',').map((s) => s.trim()).filter(Boolean);
        const emails = emailsRaw.split(',').map((s) => s.trim()).filter(Boolean);
        const checkedLabelIds = new Set(
            Array.from(root.querySelectorAll('.edit-label-cb:checked')).map((cb) => cb.value)
        );
        const newLabelNames = newLabelsRaw.split(',').map((s) => s.trim()).filter(Boolean);

        this._savingEdit = true;
        this._error = '';
        this._renderBody();
        try {
            const contactsApi = this._tools?.contacts;
            if (!contactsApi?.update) {
                throw new Error('Updating contacts is not supported by this provider.');
            }

            const updated = await contactsApi.update(selected.id, {
                displayName,
                title,
                organization,
                phones,
                emails,
                notes
            });

            // Sync existing checked/unchecked labels
            const prevLabelIds = new Set(selected.labelIds);
            for (const lbl of this._labels) {
                const wasChecked = prevLabelIds.has(lbl.id) || prevLabelIds.has(lbl.name);
                const isChecked = checkedLabelIds.has(lbl.id);
                if (isChecked && !wasChecked && typeof contactsApi.addLabel === 'function') {
                    await contactsApi.addLabel(lbl.id, selected.id);
                } else if (!isChecked && wasChecked && typeof contactsApi.removeLabel === 'function') {
                    await contactsApi.removeLabel(lbl.id, selected.id);
                }
            }

            // Create and attach any newly typed labels
            const createdLabelIds = [];
            for (const name of newLabelNames) {
                const existing = this._labels.find((l) => l.name.toLowerCase() === name.toLowerCase());
                let targetId = existing?.id;
                if (!targetId) {
                    if (typeof contactsApi.createLabel === 'function') {
                        const createdGroup = await contactsApi.createLabel(name);
                        targetId = createdGroup?.resourceName || createdGroup?.id || name;
                        this._labels.push({ id: targetId, name: createdGroup?.formattedName || createdGroup?.name || name });
                    } else {
                        targetId = name;
                        this._labels.push({ id: targetId, name });
                    }
                }
                if (typeof contactsApi.addLabel === 'function') {
                    await contactsApi.addLabel(targetId, selected.id);
                }
                createdLabelIds.push(targetId);
            }

            // Update local contact record
            const idx = this._contacts.findIndex((c) => getContactId(c) === selected.id);
            const nextLabelIds = [...new Set([...checkedLabelIds, ...createdLabelIds])];
            if (idx !== -1) {
                const merged = { ...this._contacts[idx], ...(updated && typeof updated === 'object' ? updated : {}) };
                if (displayName) merged.displayName = displayName;
                if (Array.isArray(merged.memberships) || nextLabelIds.some((id) => id.startsWith('contactGroups/'))) {
                    merged.memberships = nextLabelIds.map((id) => ({ contactGroupMembership: { contactGroupResourceName: id } }));
                } else {
                    merged.categories = nextLabelIds;
                }
                this._contacts[idx] = merged;
                this._selectedContactId = getContactId(merged);
            }
            this._editing = false;
        } catch (err) {
            this._error = err?.message || 'Failed to update contact.';
        } finally {
            this._savingEdit = false;
            this._renderBody();
        }
    }

    async _deleteSelectedContact(selected) {
        if (!selected || this._savingEdit) return;
        const contactsApi = this._tools?.contacts;
        if (!contactsApi?.delete) {
            this._error = 'Deleting contacts is not supported by this provider.';
            this._renderBody();
            return;
        }
        this._savingEdit = true;
        this._error = '';
        this._renderBody();
        try {
            await contactsApi.delete(selected.id);
            this._contacts = this._contacts.filter((c) => getContactId(c) !== selected.id);
            this._selectedContactId = null;
            this._editing = false;
        } catch (err) {
            this._error = err?.message || 'Failed to delete contact.';
        } finally {
            this._savingEdit = false;
            this._renderBody();
        }
    }

    _hasLabelAssociations(lbl) {
        return this._contacts.some((raw) => {
            const c = normalizeContact(raw);
            return c.labelIds.includes(lbl.id) || c.labelIds.includes(lbl.name);
        });
    }

    async _deleteLabel(labelId) {
        if (!labelId || this._savingEdit) return;
        const contactsApi = this._tools?.contacts;
        if (typeof contactsApi?.deleteLabel !== 'function') {
            this._error = 'Deleting labels is not supported by this provider.';
            this._renderBody();
            return;
        }
        this._error = '';
        try {
            await contactsApi.deleteLabel(labelId);
            this._labels = this._labels.filter((l) => l.id !== labelId);
            if (this._selectedLabelId === labelId) {
                this._selectedLabelId = null;
            }
        } catch (err) {
            this._error = err?.message || 'Failed to delete label.';
        } finally {
            this._renderBody();
        }
    }

    _renderShell() {
        this.shadowRoot.innerHTML = `
            <style>
                :host { display: block; font-family: Inter, system-ui, -apple-system, sans-serif; color: #111827; }
                .card { border: 1px solid #e5e7eb; border-radius: 10px; background: #fff; padding: 14px; }
                .header { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 10px; }
                .header h3 { margin: 0; font-size: 14px; font-weight: 600; }
                .search-row { display: flex; gap: 8px; margin-bottom: 10px; }
                input[type="search"], .draft-input {
                    padding: 7px 10px; border: 1px solid #d1d5db; border-radius: 6px; font-size: 13px; font-family: inherit;
                }
                input[type="search"] { flex: 1; }
                button {
                    padding: 7px 12px; border: 1px solid #d1d5db; border-radius: 6px;
                    background: #f9fafb; font-size: 13px; font-weight: 500; cursor: pointer; font-family: inherit; color: #111827;
                }
                button:hover:not(:disabled) { background: #f3f4f6; }
                button:disabled { opacity: 0.6; cursor: not-allowed; }
                button.primary { background: #2563eb; border-color: #2563eb; color: #fff; }
                button.primary:hover:not(:disabled) { background: #1d4ed8; }
                button.danger { background: #fee2e2; border-color: #fecaca; color: #b91c1c; }
                button.danger:hover:not(:disabled) { background: #fecaca; }
                .labels-bar { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
                .labels-bar[hidden] { display: none; }
                .label-pill {
                    display: inline-flex; align-items: center; border-radius: 999px;
                    background: #f3f4f6; border: 1px solid #e5e7eb; overflow: hidden;
                }
                .label-pill.active { background: #2563eb; border-color: #2563eb; }
                .label-btn {
                    padding: 4px 10px; border: none; border-radius: 0; font-size: 12px;
                    background: transparent; color: #374151;
                }
                .label-pill.active .label-btn { color: #fff; }
                .label-del-btn {
                    padding: 4px 4px 4px 8px; border: none; border-radius: 0; font-size: 12px; line-height: 1;
                    background: transparent; color: #6b7280;
                }
                .label-del-btn:hover:not(:disabled) { background: rgba(239, 68, 68, 0.12); color: #dc2626; }
                .label-pill.active .label-del-btn { color: #dbeafe; }
                .label-pill.active .label-del-btn:hover:not(:disabled) { color: #fff; background: rgba(0, 0, 0, 0.15); }
                .note { font-size: 12px; color: #b45309; background: #fffbeb; border: 1px solid #fde68a; border-radius: 6px; padding: 6px 10px; margin-bottom: 10px; }
                .note[hidden] { display: none; }
                .columns { display: grid; grid-template-columns: minmax(220px, 1fr) minmax(240px, 1.2fr); gap: 12px; align-items: stretch; }
                @media (max-width: 640px) { .columns { grid-template-columns: 1fr; } }
                .contacts-col { border: 1px solid #e5e7eb; border-radius: 8px; background: #f9fafb; height: 340px; overflow-y: auto; padding: 6px; }
                .list { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
                .contact {
                    display: flex; align-items: center; gap: 10px; padding: 8px 10px;
                    border: 1px solid #e5e7eb; border-radius: 8px; background: #fff; cursor: pointer; text-align: left; width: 100%;
                }
                .contact:hover { border-color: #cbd5e1; background: #f8fafc; }
                .contact.selected { border-color: #2563eb; background: #eff6ff; }
                .avatar { width: 32px; height: 32px; border-radius: 999px; background: #e0e7ff; color: #3730a3; font-weight: 600; font-size: 13px; display: grid; place-items: center; flex-shrink: 0; }
                .meta { min-width: 0; flex: 1; }
                .name { font-size: 13px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
                .sub { font-size: 12px; color: #6b7280; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
                .draft-card { padding: 10px; border: 1px solid #93c5fd; border-radius: 8px; background: #eff6ff; display: grid; gap: 6px; }
                .draft-input { width: 100%; box-sizing: border-box; background: #fff; }
                .draft-actions { display: flex; gap: 6px; margin-top: 2px; }
                .draft-actions button { padding: 5px 10px; font-size: 12px; }
                .detail-col {
                    border: 1px solid #e5e7eb; border-radius: 8px; background: #fff; padding: 8px;
                    min-height: 340px; height: 100%; box-sizing: border-box; display: flex; flex-direction: column;
                }
                .detail-head { display: flex; align-items: center; gap: 12px; padding-bottom: 12px; border-bottom: 1px solid #f3f4f6; margin-bottom: 12px; }
                .detail-avatar { width: 44px; height: 44px; border-radius: 999px; background: #e0e7ff; color: #3730a3; font-weight: 700; font-size: 16px; display: grid; place-items: center; flex-shrink: 0; }
                .detail-name { font-size: 15px; font-weight: 700; color: #111827; }
                .detail-role { font-size: 12px; color: #6b7280; margin-top: 2px; }
                .detail-sections { display: grid; gap: 10px; font-size: 13px; overflow-y: auto; }
                .detail-section-label { font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: #6b7280; margin-bottom: 2px; }
                .detail-row { display: flex; align-items: baseline; gap: 6px; line-height: 1.4; }
                .detail-row a { color: #2563eb; text-decoration: none; }
                .detail-row a:hover { text-decoration: underline; }
                .detail-type { font-size: 11px; color: #6b7280; }
                .detail-tags { display: flex; flex-wrap: wrap; gap: 4px; }
                .detail-tag { font-size: 11px; padding: 2px 8px; border-radius: 999px; background: #f3f4f6; color: #374151; }
                .empty { font-size: 13px; color: #6b7280; padding: 24px 12px; text-align: center; }
                .detail-empty { margin: auto; font-size: 13px; color: #6b7280; text-align: center; }
                .detail-actions { margin-top: auto; padding-top: 12px; display: flex; justify-content: flex-end; gap: 8px; }
                .edit-form { display: grid; gap: 8px; overflow-y: auto; padding-right: 2px; }
                .edit-field { display: grid; gap: 3px; }
                .edit-field label { font-size: 11px; font-weight: 600; color: #4b5563; }
                .edit-field input, .edit-field textarea {
                    width: 100%; box-sizing: border-box; padding: 6px 8px;
                    border: 1px solid #d1d5db; border-radius: 6px; font-size: 12.5px; font-family: inherit;
                }
                .edit-field textarea { resize: vertical; min-height: 52px; }
                .edit-labels-list { display: flex; flex-wrap: wrap; gap: 6px; }
                .edit-label-chip {
                    display: inline-flex; align-items: center; font-size: 12px;
                    padding: 0px 3px; border-radius: 6px; background: #f3f4f6; border: 1px solid #e5e7eb; cursor: pointer;
                }
            </style>
            <div class="card">
                <div class="note" id="contactsError" hidden></div>
                <div class="search-row">
                    <input type="search" id="contactSearchInput" value="${escapeHtml(this._query)}" placeholder="Search contacts..." aria-label="Search contacts">
                    <button type="button" id="newContactBtn" class="primary">New</button>
                </div>
                <div class="labels-bar" id="labelsBar" hidden></div>
                <div class="columns">
                    <div class="contacts-col" id="contactsCol"></div>
                    <div class="detail-col" id="detailCol"></div>
                </div>
            </div>
        `;

        const searchInput = this.shadowRoot.getElementById('contactSearchInput');
        searchInput?.addEventListener('input', (e) => {
            this._query = e.target.value;
            this._renderBody();
        });
        searchInput?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                this._query = e.target.value;
                this._handleSearchEnter();
            }
        });
        this.shadowRoot.getElementById('newContactBtn')?.addEventListener('click', () => {
            this._startNewContact();
        });
        this._shellRendered = true;
    }

    _renderBody() {
        if (!this._shellRendered) {
            this._renderShell();
        }
        const root = this.shadowRoot;

        const errEl = root.getElementById('contactsError');
        if (errEl) {
            errEl.textContent = this._error || '';
            errEl.hidden = !this._error;
        }

        const labelsBar = root.getElementById('labelsBar');
        if (labelsBar) {
            if (this._labels.length > 0) {
                labelsBar.hidden = false;
                labelsBar.innerHTML = this._labels.map((lbl) => {
                    const isActive = this._selectedLabelId === lbl.id;
                    const canDelete = lbl.deletable !== false && !this._hasLabelAssociations(lbl);
                    return `
                        <span class="label-pill ${isActive ? 'active' : ''}">
                            ${canDelete ? `<button type="button" class="label-del-btn" data-delete-label-id="${escapeHtml(lbl.id)}" title="Delete unused label" aria-label="Delete label ${escapeHtml(lbl.name)}">×</button>` : ''}
                            <button type="button" class="label-btn" data-label-id="${escapeHtml(lbl.id)}" aria-pressed="${isActive ? 'true' : 'false'}">${escapeHtml(lbl.name)}</button>
                        </span>
                    `;
                }).join('');
                labelsBar.querySelectorAll('.label-btn').forEach((btn) => {
                    btn.addEventListener('click', () => {
                        const id = btn.dataset.labelId;
                        this._selectedLabelId = this._selectedLabelId === id ? null : id;
                        this._renderBody();
                    });
                });
                labelsBar.querySelectorAll('.label-del-btn').forEach((btn) => {
                    btn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        this._deleteLabel(btn.dataset.deleteLabelId);
                    });
                });
            } else {
                labelsBar.hidden = true;
                labelsBar.innerHTML = '';
            }
        }

        const filtered = this._filteredContacts();
        const contactsCol = root.getElementById('contactsCol');
        if (contactsCol) {
            const draftHtml = this._draft ? `
                <li class="draft-card">
                    <input type="text" class="draft-input" id="newContactName" value="${escapeHtml(this._draft.name)}" placeholder="Name" aria-label="Contact name" ${this._savingDraft ? 'disabled' : ''}>
                    <input type="tel" class="draft-input" id="newContactPhone" value="${escapeHtml(this._draft.phone)}" placeholder="Phone (optional)" aria-label="Contact phone" ${this._savingDraft ? 'disabled' : ''}>
                    <input type="email" class="draft-input" id="newContactEmail" value="${escapeHtml(this._draft.email)}" placeholder="Email (optional)" aria-label="Contact email" ${this._savingDraft ? 'disabled' : ''}>
                    <div class="draft-actions">
                        <button type="button" id="saveNewContactBtn" class="primary" ${this._savingDraft ? 'disabled' : ''}>${this._savingDraft ? 'Saving...' : 'Save'}</button>
                        <button type="button" id="cancelNewContactBtn" ${this._savingDraft ? 'disabled' : ''}>Cancel</button>
                    </div>
                </li>
            ` : '';

            const cardsHtml = filtered.map((c) => {
                const subText = c.primaryPhone
                    ? `${c.primaryPhone} • ${c.primaryEmail}`
                    : c.primaryEmail;
                const isSelected = c.id && c.id === this._selectedContactId;
                return `
                    <li>
                        <button type="button" class="contact ${isSelected ? 'selected' : ''}" data-contact-id="${escapeHtml(c.id)}">
                            <div class="avatar">${escapeHtml(c.name.slice(0, 1).toUpperCase())}</div>
                            <div class="meta">
                                <div class="name">${escapeHtml(c.name)}</div>
                                ${subText ? `<div class="sub">${escapeHtml(subText)}</div>` : ''}
                            </div>
                        </button>
                    </li>
                `;
            }).join('');

            if (draftHtml || cardsHtml) {
                contactsCol.innerHTML = `<ul class="list">${draftHtml}${cardsHtml}</ul>`;
            } else {
                contactsCol.innerHTML = `<div class="empty">${this._loading ? 'Loading contacts...' : 'No contacts found.'}</div>`;
            }

            if (this._draft) {
                const saveBtn = root.getElementById('saveNewContactBtn');
                const cancelBtn = root.getElementById('cancelNewContactBtn');
                saveBtn?.addEventListener('click', () => this._saveNewContact());
                cancelBtn?.addEventListener('click', () => this._cancelNewContact());
                for (const inputId of ['newContactName', 'newContactPhone', 'newContactEmail']) {
                    root.getElementById(inputId)?.addEventListener('keydown', (e) => {
                        if (e.key === 'Enter') {
                            e.preventDefault();
                            this._saveNewContact();
                        } else if (e.key === 'Escape') {
                            e.preventDefault();
                            this._cancelNewContact();
                        }
                    });
                }
            }

            contactsCol.querySelectorAll('.contact').forEach((btn) => {
                btn.addEventListener('click', () => {
                    this._selectedContactId = btn.dataset.contactId;
                    this._editing = false;
                    this._renderBody();
                });
            });
        }

        const detailCol = root.getElementById('detailCol');
        if (detailCol) {
            const selected = filtered.find((c) => c.id === this._selectedContactId)
                || this._contacts.map(normalizeContact).find((c) => c.id === this._selectedContactId);

            if (!selected) {
                detailCol.innerHTML = `<div class="detail-empty">${this._loading ? 'Loading...' : 'Select a contact to view details.'}</div>`;
            } else if (this._editing) {
                const selectedLabelSet = new Set(selected.labelIds);
                const labelCheckboxes = this._labels.map((lbl) => {
                    const checked = selectedLabelSet.has(lbl.id) || selectedLabelSet.has(lbl.name);
                    return `
                        <label class="edit-label-chip">
                            <input type="checkbox" class="edit-label-cb" value="${escapeHtml(lbl.id)}" ${checked ? 'checked' : ''} ${this._savingEdit ? 'disabled' : ''}>
                            <span>${escapeHtml(lbl.name)}</span>
                        </label>
                    `;
                }).join('');

                detailCol.innerHTML = `
                    <div class="edit-form" id="editContactForm">
                        <div class="edit-field">
                            <label for="editContactName">Name</label>
                            <input type="text" id="editContactName" value="${escapeHtml(selected.name === '(No name)' ? '' : selected.name)}" ${this._savingEdit ? 'disabled' : ''}>
                        </div>
                        <div class="edit-field">
                            <label for="editContactTitle">Title</label>
                            <input type="text" id="editContactTitle" value="${escapeHtml(selected.title)}" ${this._savingEdit ? 'disabled' : ''}>
                        </div>
                        <div class="edit-field">
                            <label for="editContactOrg">Organization</label>
                            <input type="text" id="editContactOrg" value="${escapeHtml(selected.org)}" ${this._savingEdit ? 'disabled' : ''}>
                        </div>
                        <div class="edit-field">
                            <label for="editContactPhones">Phone(s) (comma-separated)</label>
                            <input type="text" id="editContactPhones" value="${escapeHtml(selected.phones.map((p) => p.value).join(', '))}" ${this._savingEdit ? 'disabled' : ''}>
                        </div>
                        <div class="edit-field">
                            <label for="editContactEmails">Email(s) (comma-separated)</label>
                            <input type="text" id="editContactEmails" value="${escapeHtml(selected.emails.map((e) => e.value).join(', '))}" ${this._savingEdit ? 'disabled' : ''}>
                        </div>
                        <div class="edit-field">
                            <label for="editContactNewLabel">Labels</label>
                            ${labelCheckboxes ? `<div class="edit-labels-list">${labelCheckboxes}</div>` : ''}
                            <input type="text" id="editContactNewLabel" placeholder="Type new label to create..." ${this._savingEdit ? 'disabled' : ''}>
                        </div>
                        <div class="edit-field">
                            <label for="editContactNotes">Notes</label>
                            <textarea id="editContactNotes" ${this._savingEdit ? 'disabled' : ''}>${escapeHtml(selected.notes)}</textarea>
                        </div>
                    </div>
                    <div class="detail-actions">
                        <button type="button" id="saveEditContactBtn" class="primary" ${this._savingEdit ? 'disabled' : ''}>${this._savingEdit ? 'Saving...' : 'Save'}</button>
                        <button type="button" id="deleteEditContactBtn" class="danger" ${this._savingEdit ? 'disabled' : ''}>Delete</button>
                        <button type="button" id="cancelEditContactBtn" ${this._savingEdit ? 'disabled' : ''}>Cancel</button>
                    </div>
                `;

                root.getElementById('saveEditContactBtn')?.addEventListener('click', () => this._saveEditedContact(selected));
                root.getElementById('deleteEditContactBtn')?.addEventListener('click', () => this._deleteSelectedContact(selected));
                root.getElementById('cancelEditContactBtn')?.addEventListener('click', () => {
                    this._editing = false;
                    this._error = '';
                    this._renderBody();
                });
            } else {
                const labelMap = new Map(this._labels.map((l) => [l.id, l.name]));
                const labelNames = selected.labelIds
                    .map((id) => labelMap.get(id) || (id.startsWith('contactGroups/') ? '' : id))
                    .filter(Boolean);
                const role = [selected.title, selected.org].filter(Boolean).join(' • ');

                detailCol.innerHTML = `
                    <div class="detail-head">
                        <div class="detail-avatar">${escapeHtml(selected.name.slice(0, 1).toUpperCase())}</div>
                        <div>
                            <div class="detail-name">${escapeHtml(selected.name)}</div>
                            ${role ? `<div class="detail-role">${escapeHtml(role)}</div>` : ''}
                        </div>
                    </div>
                    <div class="detail-sections">
                        ${selected.phones.length ? `
                            <div>
                                <div class="detail-section-label">Phone</div>
                                ${selected.phones.map((p) => `
                                    <div class="detail-row">
                                        <a href="tel:${escapeHtml(p.value)}">${escapeHtml(p.value)}</a>
                                        ${p.type ? `<span class="detail-type">(${escapeHtml(p.type)})</span>` : ''}
                                    </div>
                                `).join('')}
                            </div>
                        ` : ''}
                        ${selected.emails.length ? `
                            <div>
                                <div class="detail-section-label">Email</div>
                                ${selected.emails.map((e) => `
                                    <div class="detail-row">
                                        <a href="mailto:${escapeHtml(e.value)}">${escapeHtml(e.value)}</a>
                                        ${e.type ? `<span class="detail-type">(${escapeHtml(e.type)})</span>` : ''}
                                    </div>
                                `).join('')}
                            </div>
                        ` : ''}
                        ${selected.addresses.length ? `
                            <div>
                                <div class="detail-section-label">Address</div>
                                ${selected.addresses.map((a) => `
                                    <div class="detail-row">
                                        <span>${escapeHtml(a.value)}</span>
                                        ${a.type ? `<span class="detail-type">(${escapeHtml(a.type)})</span>` : ''}
                                    </div>
                                `).join('')}
                            </div>
                        ` : ''}
                        ${labelNames.length ? `
                            <div>
                                <div class="detail-section-label">Labels</div>
                                <div class="detail-tags">
                                    ${labelNames.map((n) => `<span class="detail-tag">${escapeHtml(n)}</span>`).join('')}
                                </div>
                            </div>
                        ` : ''}
                        ${selected.notes ? `
                            <div>
                                <div class="detail-section-label">Notes</div>
                                <div class="detail-row"><span>${escapeHtml(selected.notes)}</span></div>
                            </div>
                        ` : ''}
                    </div>
                    <div class="detail-actions">
                        <button type="button" id="editContactBtn">Edit</button>
                    </div>
                `;

                root.getElementById('editContactBtn')?.addEventListener('click', () => {
                    this._editing = true;
                    this._error = '';
                    this._renderBody();
                    root.getElementById('editContactName')?.focus();
                });
            }
        }
    }

    render() {
        if (!this._shellRendered) {
            this._renderShell();
        }
        this._renderBody();
    }
}

if (typeof customElements !== 'undefined' && !customElements.get('contacts-ui')) {
    customElements.define('contacts-ui', ContactsUIElement);
}

export const ContactsUI = {
    connect(tools, { platform = 'Contacts' } = {}) {
        const el = document.createElement('contacts-ui');
        el.platform = platform;
        el.tools = tools;
        return el;
    }
};

// Keep source IDs intact for writes while namespacing IDs in the shared view.
export function unifiedCalendarProvider(sources, onError = () => {}) {
    const wrap = (key, event) => ({ ...event, id: JSON.stringify([key, event.id]), _source: key });
    const route = id => {
        const [key, originalId] = JSON.parse(id);
        const provider = sources[key]?.calendar || sources[key];
        if (!provider) throw new Error('Calendar source is disconnected.');
        return { key, originalId, provider };
    };
    const api = {
        sources: Object.keys(sources),
        sourceLabels: { local: 'This browser' },
        createSource: Object.keys(sources)[0],
        async getEvents(options) {
            const entries = Object.entries(sources);
            const results = await Promise.allSettled(entries.map(async ([key, tools]) => {
                const events = await (tools.calendar || tools).getEvents(options);
                return events.map(event => wrap(key, event));
            }));
            const errors = results.flatMap((result, i) => result.status === 'rejected'
                ? [`${entries[i][0]}: ${result.reason?.message || result.reason}`] : []);
            onError(errors.join(' · '));
            return results.flatMap(result => result.status === 'fulfilled' ? result.value : []);
        },
        async updateEvent(id, patch, calendarId) {
            const { key, originalId, provider } = route(id);
            return wrap(key, { id: originalId, ...await provider.updateEvent(originalId, patch, calendarId) });
        },
        async deleteEvent(id, calendarId) {
            const { originalId, provider } = route(id);
            return provider.deleteEvent(originalId, calendarId);
        }
    };
    if (api.sources.length) api.newEvent = async (event, calendarId) => {
        const key = api.createSource;
        const provider = sources[key]?.calendar || sources[key];
        return wrap(key, await provider.newEvent(event, calendarId));
    };
    return api;
}

/**
 * <task-time-connector> Web Component.
 * Displays Google, Microsoft, and Apple connection buttons ("Connect ⚫️" / "Connected 🟢"),
 * handles new connection flows (OAuth for Google/Microsoft; App-Specific Password + account.apple.com
 * window for Apple). The render target always contains one unified calendar;
 * connected accounts add their events and offer account tools in a modal.
 */
export class TaskTimeConnector extends HTMLElement {
    constructor() {
        super();
        this.attachShadow({ mode: 'open' });
        this._providers = { google: null, microsoft: null, apple: null };
        this._status = { google: false, microsoft: false, apple: false };
        this._visible = { google: true, microsoft: true, apple: true };
        this._activeModalPlatform = null;
        this._activeTab = 'calendar';
        this._renderTarget = null;
        this._externalBodyHost = null;
        this._onAuthExpired = () => this.refreshStatus();
    }

    /** Destination for the persistent unified calendar; defaults to this component. */
    set renderTarget(target) {
        this._renderTarget = target || null;
        if (this.isConnected) this._ensureCalendar();
    }

    set taskSchedule(value) {
        this._taskSchedule = value;
        this._syncCalendarTasks();
    }
    get taskSchedule() { return this._taskSchedule; }

    _syncCalendarTasks() {
        if (!this._calendar) return;
        this._calendar.taskSchedule = this._taskSchedule;
    }

    scrollToNow() { return this._calendar?.scrollToNow(); }

    _ensureCalendar() {
        const target = this.renderTarget || this;
        if (!this._calendar) {
            this._calendar = Calendar.connect(null, { mode: 'day' });
            this._calendar.setAttribute('fill-height', '');
        }
        if (this._calendar.parentNode !== target) target.appendChild(this._calendar);
        this._syncCalendarTasks();
    }

    get renderTarget() {
        const target = this._renderTarget || this.getAttribute('render-target');
        return typeof target === 'string' ? this.ownerDocument.querySelector(target) : target;
    }

    set providers(map) {
        this._providers = { ...this._providers, ...(map || {}) };
        this.refreshStatus();
    }

    get providers() {
        return this._providers;
    }

    connectedCallback() {
        this._authIDs = loadAuthIDs();
        this._renderShell();
        this._ensureCalendar();
        window.addEventListener('gtools:auth-expired', this._onAuthExpired);
        window.addEventListener('tasktime:auth-changed', this._onAuthExpired);
        this.refreshStatus();
    }

    disconnectedCallback() {
        this._calendar?.remove();
        window.removeEventListener('gtools:auth-expired', this._onAuthExpired);
        window.removeEventListener('tasktime:auth-changed', this._onAuthExpired);
    }

    async refreshStatus() {
        const request = this._statusRequest = (this._statusRequest || 0) + 1;
        const next = { google: false, microsoft: false, apple: false };
        for (const key of ['google', 'microsoft', 'apple']) {
            const tools = this._providers[key];
            if (tools?.auth?.isAuthenticated) {
                try {
                    next[key] = Boolean(await tools.auth.isAuthenticated());
                } catch {
                    next[key] = false;
                }
            }
        }
        if (request !== this._statusRequest) return { ...this._status };
        const changed = JSON.stringify(next) !== JSON.stringify(this._status);
        this._status = next;
        this._updateButtons();
        if (this._calendar && (changed || !this._calendar.provider)) {
            this._updateCalendarSources();
        }
        return { ...next };
    }

    _updateCalendarSources() {
        if (!this._calendar) return;
        const sources = Object.fromEntries(Object.entries(this._providers).filter(([key]) => this._status[key] && this._visible[key]));
        // Browser-stored events are always available, with or without a connected account.
        sources.local = createLocalCalendarProvider();
        this._calendar.provider = unifiedCalendarProvider(sources, message => this._showMessage(message));
    }

    _toggleVisibility(platform) {
        if (!this._status[platform]) return;
        this._visible[platform] = !this._visible[platform];
        this._updateButtons();
        this._updateCalendarSources();
    }

    _notifyAuthChanged(platform, connected) {
        this.dispatchEvent(new CustomEvent('connector:auth-changed', {
            detail: { platform, connected },
            bubbles: true,
            composed: true
        }));
        window.dispatchEvent(new CustomEvent('tasktime:auth-changed', {
            detail: { platform, connected }
        }));
    }

    _updateButtons() {
        for (const key of ['google', 'microsoft', 'apple']) {
            const btn = this.shadowRoot.querySelector(`button[data-platform="${key}"]`);
            if (!btn) continue;
            const connected = this._status[key];
            const meta = PLATFORM_META[key];
            btn.dataset.connected = String(connected);
            btn.classList.toggle('is-connected', connected);
            const show = this.shadowRoot.querySelector(`button[data-show="${key}"]`);
            if (show) {
                show.hidden = !connected;
                show.setAttribute('aria-pressed', String(this._visible[key]));
                show.setAttribute('aria-label', `Show ${meta.name} events in calendar`);
                show.textContent = `Show ${this._visible[key] ? '🟢' : '⚫️'}`;
            }
            btn.innerHTML = `
                <span class="plat-name">${meta.name}</span>
                <span class="plat-state">${connected ? 'Connected 🟢' : 'Connect ⚫️'}</span>
            `;
        }
    }

    async _handlePlatformClick(platform) {
        const tools = this._providers[platform];
        if (!tools) {
            this._showMessage(`${PLATFORM_META[platform].name} provider is not configured.`);
            return;
        }
        await this.refreshStatus();
        if (this._status[platform]) {
            this._openConnectedModal(platform);
            return;
        }
        if (platform === 'apple') {
            this._openAppleAuthModal();
            return;
        }
        await this._startOAuthFlow(platform);
    }

    async _startOAuthFlow(platform) {
        const tools = this._providers[platform];
        const config = await (this._authIDs || loadAuthIDs());
        const savedClientId = configValue(config[platform]?.clientId) || (await tools.auth.getClientId?.()) || '';
        const savedTenantId = platform === 'microsoft' ? (configValue(config.microsoft?.tenantId) || (await tools.auth.getTenantId?.()) || 'common') : '';

        if (savedClientId) {
            try {
                await tools.auth.connect(
                    platform === 'microsoft'
                        ? { clientId: savedClientId, tenantId: savedTenantId }
                        : { clientId: savedClientId }
                );
                await this.refreshStatus();
                this._notifyAuthChanged(platform, true);
                return;
            } catch (err) {
                this._showOAuthPromptModal(platform, savedClientId, savedTenantId, err?.message);
                return;
            }
        }
        this._showOAuthPromptModal(platform, savedClientId, savedTenantId);
    }

    _showOAuthPromptModal(platform, clientId = '', tenantId = 'common', initialError = '') {
        const dialog = this.shadowRoot.getElementById('oauthDialog');
        const titleEl = this.shadowRoot.getElementById('oauthDialogTitle');
        const clientInput = this.shadowRoot.getElementById('oauthClientIdInput');
        const tenantWrap = this.shadowRoot.getElementById('oauthTenantWrap');
        const tenantInput = this.shadowRoot.getElementById('oauthTenantIdInput');
        const errEl = this.shadowRoot.getElementById('oauthError');
        const msStepsEl = this.shadowRoot.getElementById('msSetupSteps');
        const googleStepsEl = this.shadowRoot.getElementById('googleSetupSteps');
        const msRedirectEl = this.shadowRoot.getElementById('msRedirectUri');
        const msOpenPortalBtn = this.shadowRoot.getElementById('msOpenPortalBtn');
        const form = this.shadowRoot.getElementById('oauthForm');

        const isMs = platform === 'microsoft';
        titleEl.textContent = `Connect ${PLATFORM_META[platform].name}`;
        clientInput.value = clientId;
        tenantWrap.hidden = !isMs;
        msStepsEl.hidden = !isMs;
        googleStepsEl.hidden = isMs;
        msOpenPortalBtn.hidden = !isMs;
        if (isMs) {
            tenantInput.value = tenantId || 'common';
            msRedirectEl.textContent = `${window.location.origin}${window.location.pathname}`;
        }
        errEl.textContent = initialError || '';
        errEl.hidden = !initialError;

        form.onsubmit = async (e) => {
            e.preventDefault();
            errEl.hidden = true;
            const cid = clientInput.value.trim();
            if (!cid) {
                errEl.textContent = 'Client ID is required.';
                errEl.hidden = false;
                return;
            }
            const submitBtn = this.shadowRoot.getElementById('oauthSubmitBtn');
            submitBtn.disabled = true;
            submitBtn.textContent = 'Connecting...';
            try {
                const tools = this._providers[platform];
                if (platform === 'microsoft') {
                    await tools.auth.connect({ clientId: cid, tenantId: tenantInput.value.trim() || 'common' });
                } else {
                    await tools.auth.connect({ clientId: cid });
                }
                dialog.close();
                await this.refreshStatus();
                this._notifyAuthChanged(platform, true);
            } catch (err) {
                errEl.textContent = err?.message || 'Authentication failed.';
                errEl.hidden = false;
            } finally {
                submitBtn.disabled = false;
                submitBtn.textContent = 'Authorize';
            }
        };

        dialog.showModal();
    }

    async _openAppleAuthModal() {
        window.open(APPLE_MANAGE_URL, '_blank', 'noopener');

        const dialog = this.shadowRoot.getElementById('appleDialog');
        const idInput = this.shadowRoot.getElementById('appleIdInput');
        const passInput = this.shadowRoot.getElementById('appleAppPasswordInput');
        const proxyInput = this.shadowRoot.getElementById('appleProxyUrlInput');
        const errEl = this.shadowRoot.getElementById('appleError');
        const saveAnywayBtn = this.shadowRoot.getElementById('appleSaveAnywayBtn');
        const form = this.shadowRoot.getElementById('appleForm');

        const config = await (this._authIDs || loadAuthIDs());
        const configuredProxy = configValue(config.apple?.proxyUrl);
        const existing = await this._providers.apple?.auth?.getCredentials?.().catch(() => null);
        idInput.value = existing?.appleId || '';
        passInput.value = existing?.appPassword || '';
        proxyInput.value = existing?.proxyUrl || configuredProxy;
        errEl.hidden = true;
        saveAnywayBtn.hidden = true;

        form.onsubmit = async (e) => {
            e.preventDefault();
            errEl.hidden = true;
            saveAnywayBtn.hidden = true;
            const appleId = idInput.value.trim();
            const appPassword = passInput.value.trim();
            const proxyUrl = proxyInput.value.trim();
            const submitBtn = this.shadowRoot.getElementById('appleSubmitBtn');
            submitBtn.disabled = true;
            submitBtn.textContent = 'Connecting...';
            try {
                await this._providers.apple.auth.connect({ appleId, appPassword, proxyUrl });
                dialog.close();
                await this.refreshStatus();
                this._notifyAuthChanged('apple', true);
            } catch (err) {
                errEl.textContent = `${err?.message || 'Connection failed.'}${!proxyUrl ? ' (Browser requests to iCloud require a CORS Proxy URL, or you can save credentials locally.)' : ''}`;
                errEl.hidden = false;
                saveAnywayBtn.hidden = false;
            } finally {
                submitBtn.disabled = false;
                submitBtn.textContent = 'Save App Password';
            }
        };

        saveAnywayBtn.onclick = async () => {
            try {
                await this._providers.apple.auth.setCredentials({
                    appleId: idInput.value.trim(),
                    appPassword: passInput.value.trim(),
                    proxyUrl: proxyInput.value.trim()
                });
                dialog.close();
                await this.refreshStatus();
                this._notifyAuthChanged('apple', true);
            } catch (err) {
                errEl.textContent = err?.message || 'Unable to save credentials.';
                errEl.hidden = false;
            }
        };

        dialog.showModal();
    }

    _openConnectedModal(platform) {
        this._activeModalPlatform = platform;
        this._activeTab = 'calendar';
        const titleEl = this.shadowRoot.getElementById('connectedDialogTitle');
        const badgeEl = this.shadowRoot.getElementById('connectedDialogBadge');
        const meta = PLATFORM_META[platform];

        titleEl.textContent = meta.name;
        badgeEl.textContent = 'Connected 🟢';
        badgeEl.style.background = meta.badgeBg;
        badgeEl.style.color = meta.badgeText;

        this._renderTabPanel();
        this._placeConnectedBody();
    }

    _restoreConnectedBody() {}

    _placeConnectedBody() {
        const dialog = this.shadowRoot.getElementById('connectedDialog');
        if (!dialog.open) dialog.showModal();
    }

    _renderTabPanel() {
        const platform = this._activeModalPlatform;
        const tools = this._providers[platform];
        const meta = PLATFORM_META[platform];
        const root = this._externalBodyHost?.shadowRoot || this.shadowRoot;
        const mount = root.getElementById('tabPanelMount');
        if (!mount || !tools) return;

        root.querySelectorAll('[role="tab"]').forEach((tab) => {
            const active = tab.dataset.tab === this._activeTab;
            tab.setAttribute('aria-selected', String(active));
            tab.classList.toggle('active', active);
        });

        if (this._activeTab === 'calendar') {
            const note = document.createElement('p');
            note.textContent = 'Events from this account appear in the shared calendar.';
            mount.replaceChildren(note);
        } else if (this._activeTab === 'tasks') {
            mount.replaceChildren(TasksUI.connect(tools, { platform: meta.name }));
        } else if (this._activeTab === 'contacts') {
            mount.replaceChildren(ContactsUI.connect(tools, { platform: meta.name }));
        }
    }

    _showMessage(msg) {
        const statusNote = this.shadowRoot.getElementById('connectorNotice');
        if (!statusNote) return;
        statusNote.textContent = msg;
        statusNote.hidden = !msg;
    }

    _renderShell() {
        this.shadowRoot.innerHTML = `
            <style>
                :host { display: block; font-family: Inter, system-ui, -apple-system, sans-serif; }
                .bar { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: var(--connector-justify, flex-start); }
                .platform { display: flex; flex-direction: column; align-items: center; }
                .show-btn { margin-top: -1px; padding: 2px 7px; border: 1px solid #86efac; border-radius: 0 0 7px 7px; background: #f0fdf4; color: #374151; font: inherit; font-size: 12px; cursor: pointer; }
                .show-btn:hover { background: #dcfce7; }
                .show-btn[hidden] { display: none; }
                .plat-btn {
                    display: flex; flex-direction: column; justify-content: center; align-items: center;
                    padding: 3px 4px; border-radius: 10px;
                    border: 1px solid #d1d5db; background: #ffffff; color: #111827;
                    font-size: 14px; font-weight: 600; cursor: pointer;
                    transition: border-color 0.15s, box-shadow 0.15s, background-color 0.15s;
                }
                .plat-btn:hover { border-color: #9ca3af; background: #f9fafb; }
                .plat-btn.is-connected { border-color: #86efac; background: #f0fdf4; }
                .plat-state { font-size: 12px; font-weight: 500; color: #4b5563; }
                .plat-btn.is-connected .plat-state { color: #15803d; }
                .notice { margin-top: 8px; font-size: 12px; color: #b91c1c; }

                dialog {
                    border: none; border-radius: 14px; padding: 0;
                    box-shadow: 0 20px 50px rgba(15, 23, 42, 0.25);
                    width: min(92vw, 960px); max-height: 90vh;
                    background: #ffffff; color: #111827;
                }
                dialog.narrow { width: min(92vw, 480px); }
                dialog::backdrop { background: rgba(15, 23, 42, 0.5); backdrop-filter: blur(2px); }

                .modal-head {
                    display: flex; align-items: center; justify-content: space-between; gap: 12px;
                    padding: 14px 18px; border-bottom: 1px solid #e5e7eb;
                }
                .modal-title-wrap { display: flex; align-items: center; gap: 10px; }
                .modal-head h2 { margin: 0; font-size: 16px; font-weight: 600; }
                .pill { font-size: 12px; font-weight: 600; padding: 3px 10px; border-radius: 999px; }
                .head-actions { display: flex; align-items: center; gap: 8px; }
                .btn {
                    padding: 7px 12px; border-radius: 7px; border: 1px solid #d1d5db;
                    background: #ffffff; color: #374151; font-size: 13px; font-weight: 500; cursor: pointer;
                }
                .btn:hover { background: #f9fafb; }
                .btn.primary { background: #2563eb; border-color: #2563eb; color: #ffffff; }
                .btn.primary:hover { background: #1d4ed8; }
                .btn.danger { color: #b91c1c; border-color: #fecaca; background: #fef2f2; }
                .btn.danger:hover { background: #fee2e2; }
                .modal-body { padding: 16px 18px; overflow: auto; max-height: calc(90vh - 64px); }
                .connected-body { padding: 0px; }
                dialog .connected-body { overflow: auto; max-height: calc(90vh - 64px); }

                #tabPanelMount { border: 1px solid #e5e7eb; border-radius: 12px; background: #fff; overflow: hidden; }
                #tabPanelMount > * { border: 0; border-radius: 0; }
                .tabs { display: flex; gap: 6px; align-items: flex-start; padding: 0 12px; margin-top: -1px; }
                .tab-btn {
                    position: relative; padding: 8px 14px; border: 1px solid #e5e7eb;
                    border-radius: 0 0 8px 8px; background: #f3f4f6;
                    font-size: 13px; font-weight: 600; color: #6b7280; cursor: pointer;
                }
                .tab-btn:hover { background: #e5e7eb; color: #374151; }
                .tab-btn.active { color: #2563eb; background: #fff; border-top-color: #fff; }
                .tab-btn:focus-visible { outline: 2px solid #2563eb; outline-offset: 2px; z-index: 1; }

                .field { margin-bottom: 12px; }
                .field label { display: block; font-size: 13px; font-weight: 500; margin-bottom: 4px; color: #374151; }
                .field input {
                    width: 100%; box-sizing: border-box; padding: 8px 10px;
                    border: 1px solid #d1d5db; border-radius: 7px; font-size: 13px;
                }
                .steps {
                    margin: 0 0 14px; padding: 10px 12px 10px 28px;
                    background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 8px;
                    font-size: 13px; color: #374151; display: grid; gap: 4px;
                }
                .steps a { color: #2563eb; }
                [hidden] { display: none !important; }
                .err { font-size: 12px; color: #b91c1c; background: #fef2f2; border: 1px solid #fecaca; border-radius: 6px; padding: 8px 10px; margin-bottom: 12px; }
                .form-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; margin-top: 12px; }
            </style>

            <div class="bar" role="group" aria-label="TaskTime Platform Connectors">
                <div class="platform">
                <button type="button" class="plat-btn" data-platform="google">
                    <span class="plat-name">Google</span>
                    <span class="plat-state">Connect ⚫️</span>
                </button>
                <button type="button" class="show-btn" data-show="google" hidden>Show 🟢</button>
                </div>
                <div class="platform">
                <button type="button" class="plat-btn" data-platform="microsoft">
                    <span class="plat-name">Microsoft</span>
                    <span class="plat-state">Connect ⚫️</span>
                </button>
                <button type="button" class="show-btn" data-show="microsoft" hidden>Show 🟢</button>
                </div>
                <div class="platform">
                <button type="button" class="plat-btn" data-platform="apple">
                    <span class="plat-name">Apple</span>
                    <span class="plat-state">Connect ⚫️</span>
                </button>
                <button type="button" class="show-btn" data-show="apple" hidden>Show 🟢</button>
                </div>
            </div>
            <div id="connectorNotice" class="notice" hidden></div>

            <!-- OAuth Client ID Prompt Dialog (Google / Microsoft) -->
            <dialog id="oauthDialog" class="narrow" closedby="any" aria-labelledby="oauthDialogTitle">
                <div class="modal-head">
                    <h2 id="oauthDialogTitle">Connect Account</h2>
                    <button type="button" class="btn" id="oauthCloseBtn" aria-label="Close">✕</button>
                </div>
                <form id="oauthForm" class="modal-body">
                    <ol id="googleSetupSteps" class="steps" hidden>
                        <li>Create a Google OAuth client for a web application in the <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener">Google Cloud console</a>.</li>
                        <li>Configure this site's origin and enable the Google APIs you want to use, then enter the client ID below.</li>
                    </ol>
                    <ol id="msSetupSteps" class="steps" hidden>
                        <li>Sign in at <a href="${MICROSOFT_PORTAL_URL}" target="_blank" rel="noopener">Microsoft Entra App Registrations</a> (opened in a new window) and click <strong>New registration</strong>.</li>
                        <li>Set <strong>Supported account types</strong> to <em>Accounts in any organizational directory and personal Microsoft accounts</em> (or your org tenant).</li>
                        <li>Under <strong>Redirect URI</strong>, choose <strong>Single-page application (SPA)</strong> and enter:<br><code id="msRedirectUri"></code></li>
                        <li>Under <strong>API permissions</strong>, add Microsoft Graph Delegated permissions: <code>Calendars.ReadWrite</code>, <code>Contacts.ReadWrite</code>, <code>Tasks.ReadWrite</code>.</li>
                        <li>From <strong>Overview</strong>, copy the <strong>Application (client) ID</strong> (and <strong>Directory (tenant) ID</strong>, or leave <code>common</code>) below.</li>
                    </ol>
                    <div id="oauthError" class="err" hidden></div>
                    <div class="field">
                        <label for="oauthClientIdInput">OAuth Client ID</label>
                        <input id="oauthClientIdInput" type="text" required placeholder="Enter OAuth Client ID">
                    </div>
                    <div class="field" id="oauthTenantWrap" hidden>
                        <label for="oauthTenantIdInput">Tenant ID</label>
                        <input id="oauthTenantIdInput" type="text" value="common" placeholder="common">
                    </div>
                    <div class="form-actions">
                        <button type="button" class="btn" id="msOpenPortalBtn" hidden>Open Microsoft Portal</button>
                        <button type="button" class="btn" id="oauthCancelBtn">Cancel</button>
                        <button type="submit" class="btn primary" id="oauthSubmitBtn">Authorize</button>
                    </div>
                </form>
            </dialog>

            <!-- Apple App-Specific Password Dialog -->
            <dialog id="appleDialog" class="narrow" closedby="any" aria-labelledby="appleDialogTitle">
                <div class="modal-head">
                    <h2 id="appleDialogTitle">Connect Apple iCloud</h2>
                    <button type="button" class="btn" id="appleCloseBtn" aria-label="Close">✕</button>
                </div>
                <form id="appleForm" class="modal-body">
                    <ol class="steps">
                        <li>Sign in at <a href="${APPLE_MANAGE_URL}" target="_blank" rel="noopener">account.apple.com/account/manage</a> (opened in a new window).</li>
                        <li>Select <strong>App-Specific Passwords</strong> and generate a new password.</li>
                        <li>Copy the generated password and paste it into the field below.</li>
                    </ol>
                    <div id="appleError" class="err" hidden></div>
                    <div class="field">
                        <label for="appleIdInput">Apple ID (Email)</label>
                        <input id="appleIdInput" type="email" required placeholder="name@icloud.com">
                    </div>
                    <div class="field">
                        <label for="appleAppPasswordInput">App-Specific Password</label>
                        <input id="appleAppPasswordInput" type="password" required placeholder="xxxx-xxxx-xxxx-xxxx">
                    </div>
                    <div class="field" id="appleProxyWrap">
                        <label for="appleProxyUrlInput">CORS Proxy URL (optional for browser iCloud DAV)</label>
                        <input id="appleProxyUrlInput" type="url" placeholder="https://your-dav-proxy.example.com">
                        <a href="./cloud.html" target="_blank" rel="noopener">Deploy your own proxy</a>
                    </div>
                    <div class="form-actions">
                        <button type="button" class="btn" id="appleOpenManageBtn">Open Apple Account</button>
                        <button type="button" class="btn" id="appleSaveAnywayBtn" hidden>Save Locally</button>
                        <button type="submit" class="btn primary" id="appleSubmitBtn">Save App Password</button>
                    </div>
                </form>
            </dialog>

            <!-- Connected Platform Modal (Calendar, Tasks, Contacts Tabs) -->
            <dialog id="connectedDialog" closedby="any" aria-labelledby="connectedDialogTitle">
                <div class="modal-head">
                    <div class="modal-title-wrap">
                        <h2 id="connectedDialogTitle">Platform</h2>
                        <span id="connectedDialogBadge" class="pill">Connected 🟢</span>
                    </div>
                    <div class="head-actions">
                        <button type="button" class="btn danger" id="disconnectBtn">Disconnect</button>
                        <button type="button" class="btn" id="connectedCloseBtn" aria-label="Close">✕</button>
                    </div>
                </div>
                <div id="connectedBody" class="connected-body">
                    <div id="tabPanelMount" role="tabpanel"></div>
                    <div class="tabs" role="tablist" aria-label="Connected platform views">
                        <button type="button" class="tab-btn active" role="tab" data-tab="calendar" aria-selected="true">Calendar</button>
                        <button type="button" class="tab-btn" role="tab" data-tab="tasks" aria-selected="false">Tasks</button>
                        <button type="button" class="tab-btn" role="tab" data-tab="contacts" aria-selected="false">Contacts</button>
                    </div>
                </div>
            </dialog>
        `;

        this.shadowRoot.querySelectorAll('button[data-platform]').forEach((btn) => {
            btn.addEventListener('click', () => this._handlePlatformClick(btn.dataset.platform));
        });

        this.shadowRoot.querySelectorAll('button[data-show]').forEach((btn) => {
            btn.addEventListener('click', () => this._toggleVisibility(btn.dataset.show));
        });

        const oauthDialog = this.shadowRoot.getElementById('oauthDialog');
        const appleDialog = this.shadowRoot.getElementById('appleDialog');
        const connectedDialog = this.shadowRoot.getElementById('connectedDialog');
        attachDialogLightDismissFallback(oauthDialog);
        attachDialogLightDismissFallback(appleDialog);
        attachDialogLightDismissFallback(connectedDialog);

        this.shadowRoot.getElementById('oauthCloseBtn').addEventListener('click', () => oauthDialog.close());
        this.shadowRoot.getElementById('oauthCancelBtn').addEventListener('click', () => oauthDialog.close());
        this.shadowRoot.getElementById('msOpenPortalBtn').addEventListener('click', () => {
            window.open(MICROSOFT_PORTAL_URL, '_blank', 'noopener');
        });
        this.shadowRoot.getElementById('appleCloseBtn').addEventListener('click', () => appleDialog.close());
        this.shadowRoot.getElementById('appleOpenManageBtn').addEventListener('click', () => {
            window.open(APPLE_MANAGE_URL, '_blank', 'noopener');
        });
        this.shadowRoot.getElementById('connectedCloseBtn').addEventListener('click', () => connectedDialog.close());

        this.shadowRoot.getElementById('disconnectBtn').addEventListener('click', async () => {
            const platform = this._activeModalPlatform;
            const tools = this._providers[platform];
            if (tools?.auth?.clearToken) await tools.auth.clearToken();
            else if (tools?.auth?.clearCredentials) await tools.auth.clearCredentials();
            connectedDialog.close();
            this._restoreConnectedBody();
            await this.refreshStatus();
            this._notifyAuthChanged(platform, false);
        });

        this.shadowRoot.querySelectorAll('[role="tab"]').forEach((tab) => {
            tab.addEventListener('click', () => {
                this._activeTab = tab.dataset.tab;
                this._renderTabPanel();
            });
        });
    }
}

if (typeof customElements !== 'undefined' && !customElements.get('task-time-connector')) {
    customElements.define('task-time-connector', TaskTimeConnector);
}
