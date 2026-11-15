import test from 'node:test';
import assert from 'node:assert/strict';

function createMockElement(tag = 'div') {
    return {
        tagName: tag.toUpperCase(),
        id: '',
        value: '',
        hidden: false,
        disabled: false,
        dataset: {},
        style: {},
        children: [],
        _listeners: new Map(),
        _innerHTML: '',
        classList: { add() {}, remove() {}, contains() { return false; } },
        addEventListener(type, fn) {
            if (!this._listeners.has(type)) this._listeners.set(type, []);
            this._listeners.get(type).push(fn);
        },
        dispatchEvent(evt) {
            for (const fn of this._listeners.get(evt.type) || []) fn(evt);
        },
        focus() { this._focused = true; },
        querySelector() { return null; },
        querySelectorAll() { return []; },
        getElementById() { return null; },
        set innerHTML(html) { this._innerHTML = html; },
        get innerHTML() { return this._innerHTML; }
    };
}

test('ContactsUIElement filters by search & labels, formats list rows, shows detail card, and creates contacts', async () => {
    const prevHTMLElement = globalThis.HTMLElement;
    const prevCustomElements = globalThis.customElements;

    globalThis.HTMLElement = class {
        attachShadow() {
            const root = createMockElement('shadow-root');
            const byId = new Map();
            root.setElement = (id, el) => byId.set(id, el);
            root.getElementById = (id) => byId.get(id) || null;
            this.shadowRoot = root;
            return root;
        }
    };
    globalThis.customElements = { get: () => true, define() {} };

    try {
        const { ContactsUIElement } = await import('../js/taskTimeConnector.js');
        const el = new ContactsUIElement();

        // Populate key shadowRoot elements so _renderBody populates them
        const searchInput = createMockElement('input');
        const newBtn = createMockElement('button');
        const labelsBar = createMockElement('div');
        const contactsCol = createMockElement('div');
        const detailCol = createMockElement('div');
        const errorEl = createMockElement('div');
        el.shadowRoot.setElement('contactSearchInput', searchInput);
        el.shadowRoot.setElement('newContactBtn', newBtn);
        el.shadowRoot.setElement('labelsBar', labelsBar);
        el.shadowRoot.setElement('contactsCol', contactsCol);
        el.shadowRoot.setElement('detailCol', detailCol);
        el.shadowRoot.setElement('contactsError', errorEl);
        el._shellRendered = true;

        const createdPayloads = [];
        el._tools = {
            contacts: {
                async list() {
                    return {
                        connections: [
                            {
                                resourceName: 'people/1',
                                names: [{ displayName: 'Alice Rivera' }],
                                phoneNumbers: [{ value: '+1 555-0101', type: 'mobile' }],
                                emailAddresses: [{ value: 'alice@example.com', type: 'work' }],
                                memberships: [{ contactGroupMembership: { contactGroupResourceName: 'contactGroups/vip' } }],
                                organizations: [{ name: 'Acme', title: 'CTO' }]
                            },
                            {
                                resourceName: 'people/2',
                                names: [{ displayName: 'Bob Chen' }],
                                phoneNumbers: [{ value: '+1 555-0202' }],
                                emailAddresses: [{ value: 'bob@example.com' }],
                                memberships: []
                            }
                        ]
                    };
                },
                async listLabels() {
                    return [
                        { resourceName: 'contactGroups/vip', formattedName: 'VIP', groupType: 'USER_CONTACT_GROUP', memberCount: 1 },
                        { resourceName: 'contactGroups/unused', formattedName: 'Unused', groupType: 'USER_CONTACT_GROUP', memberCount: 0 },
                        { resourceName: 'contactGroups/all', name: 'all', groupType: 'SYSTEM_CONTACT_GROUP', memberCount: 2 }
                    ];
                },
                async create(payload) {
                    createdPayloads.push(payload);
                    return {
                        resourceName: 'people/3',
                        names: [{ displayName: payload.displayName }],
                        phoneNumbers: payload.phone ? [{ value: payload.phone }] : [],
                        emailAddresses: payload.email ? [{ value: payload.email }] : []
                    };
                }
            }
        };

        await el.refresh();

        // 1. Labels bar renders VIP (without delete) and Unused (with × delete), and excludes contactGroups/all
        assert.equal(labelsBar.hidden, false);
        assert.match(labelsBar.innerHTML, /VIP/);
        assert.match(labelsBar.innerHTML, /Unused/);
        assert.doesNotMatch(labelsBar.innerHTML, /data-delete-label-id="contactGroups\/vip"/);
        assert.match(labelsBar.innerHTML, /data-delete-label-id="contactGroups\/unused"/);
        assert.doesNotMatch(labelsBar.innerHTML, />all</);

        // Delete unused label
        const deletedLabels = [];
        el._tools.contacts.deleteLabel = async (id) => { deletedLabels.push(id); };
        await el._deleteLabel('contactGroups/unused');
        assert.deepEqual(deletedLabels, ['contactGroups/unused']);
        assert.doesNotMatch(labelsBar.innerHTML, /Unused/);

        // 2. List formats "phone • email"
        assert.match(contactsCol.innerHTML, /Alice Rivera/);
        assert.match(contactsCol.innerHTML, /\+1 555-0101 • alice@example\.com/);
        assert.match(contactsCol.innerHTML, /Bob Chen/);

        // 3. Auto-filter by search query & Enter behavior
        el._query = 'bob';
        el._renderBody();
        assert.doesNotMatch(contactsCol.innerHTML, /Alice Rivera/);
        assert.match(contactsCol.innerHTML, /Bob Chen/);

        // Enter with results selects the first match and shows its details
        el._selectedContactId = null;
        el._handleSearchEnter();
        assert.equal(el._selectedContactId, 'people/2');
        assert.match(detailCol.innerHTML, /Bob Chen/);

        // Enter with no results starts a new contact prefilled with the search query
        searchInput.value = 'Zoe';
        el._query = 'Zoe';
        const enterDraftName = createMockElement('input');
        el.shadowRoot.setElement('newContactName', enterDraftName);
        el._handleSearchEnter();
        assert.equal(el._draft.name, 'Zoe');
        assert.equal(enterDraftName._focused, true);
        el._cancelNewContact();
        searchInput.value = '';

        // 4. Filter by label
        el._query = '';
        el._selectedLabelId = 'contactGroups/vip';
        el._renderBody();
        assert.match(contactsCol.innerHTML, /Alice Rivera/);
        assert.doesNotMatch(contactsCol.innerHTML, /Bob Chen/);

        // 5. Selecting a contact shows full detail card
        el._selectedLabelId = null;
        el._selectedContactId = 'people/1';
        el._renderBody();
        assert.match(detailCol.innerHTML, /Alice Rivera/);
        assert.match(detailCol.innerHTML, /CTO • Acme/);
        assert.match(detailCol.innerHTML, /VIP/);

        // 6. New contact draft prefilled from search box + Save
        searchInput.value = 'Cara';
        el._query = 'Cara';
        const draftName = createMockElement('input');
        draftName.setSelectionRange = (start, end) => { draftName._sel = [start, end]; };
        const draftPhone = createMockElement('input');
        draftPhone.value = '+1 555-0303';
        const draftEmail = createMockElement('input');
        draftEmail.value = 'cara@example.com';
        el.shadowRoot.setElement('newContactName', draftName);
        el.shadowRoot.setElement('newContactPhone', draftPhone);
        el.shadowRoot.setElement('newContactEmail', draftEmail);

        el._startNewContact();
        assert.equal(el._draft.name, 'Cara');
        assert.equal(draftName._focused, true);
        assert.match(contactsCol.innerHTML, /value="Cara"/);
        assert.match(contactsCol.innerHTML, /Save/);
        assert.match(contactsCol.innerHTML, /Cancel/);

        draftName.value = 'Cara Diaz';

        await el._saveNewContact();
        assert.deepEqual(createdPayloads, [{ displayName: 'Cara Diaz', phone: '+1 555-0303', email: 'cara@example.com' }]);
        assert.equal(el._draft, null);
        assert.equal(el._selectedContactId, 'people/3');
        assert.match(detailCol.innerHTML, /Cara Diaz/);
        assert.match(detailCol.innerHTML, /id="editContactBtn"/);

        // 7. Edit mode: form fields, new label creation, Save / Delete / Cancel
        el._editing = true;
        el._renderBody();
        assert.match(detailCol.innerHTML, /id="editContactName"/);
        assert.match(detailCol.innerHTML, /id="editContactNewLabel"/);
        assert.match(detailCol.innerHTML, /id="saveEditContactBtn"/);
        assert.match(detailCol.innerHTML, /id="deleteEditContactBtn"/);
        assert.match(detailCol.innerHTML, /id="cancelEditContactBtn"/);

        const updatedCalls = [];
        const createdLabels = [];
        const addedLabels = [];
        const deletedIds = [];
        el._tools.contacts.update = async (id, patch) => {
            updatedCalls.push({ id, patch });
            return { resourceName: id, names: [{ displayName: patch.displayName }], phoneNumbers: patch.phones.map((v) => ({ value: v })), emailAddresses: patch.emails.map((v) => ({ value: v })) };
        };
        el._tools.contacts.createLabel = async (name) => {
            createdLabels.push(name);
            return { resourceName: 'contactGroups/friends', formattedName: name };
        };
        el._tools.contacts.addLabel = async (labelId, contactId) => {
            addedLabels.push({ labelId, contactId });
        };
        el._tools.contacts.delete = async (id) => {
            deletedIds.push(id);
        };

        el.shadowRoot.setElement('editContactName', { value: 'Cara Diaz-Updated' });
        el.shadowRoot.setElement('editContactTitle', { value: 'Lead' });
        el.shadowRoot.setElement('editContactOrg', { value: 'Beta' });
        el.shadowRoot.setElement('editContactPhones', { value: '+1 555-0303' });
        el.shadowRoot.setElement('editContactEmails', { value: 'cara@example.com' });
        el.shadowRoot.setElement('editContactNotes', { value: 'Met at conf' });
        el.shadowRoot.setElement('editContactNewLabel', { value: 'Friends' });

        await el._saveEditedContact(el._contacts.map((c) => ({
            id: c.resourceName,
            name: c.names?.[0]?.displayName || c.displayName,
            title: '',
            org: '',
            phones: [],
            emails: [],
            notes: '',
            labelIds: []
        })).find((c) => c.id === 'people/3'));

        assert.equal(updatedCalls.length, 1);
        assert.equal(updatedCalls[0].patch.displayName, 'Cara Diaz-Updated');
        assert.deepEqual(createdLabels, ['Friends']);
        assert.deepEqual(addedLabels, [{ labelId: 'contactGroups/friends', contactId: 'people/3' }]);
        assert.equal(el._editing, false);
        assert.match(detailCol.innerHTML, /Friends/);

        // 8. Delete contact
        await el._deleteSelectedContact({ id: 'people/3' });
        assert.deepEqual(deletedIds, ['people/3']);
        assert.equal(el._selectedContactId, null);
    } finally {
        globalThis.HTMLElement = prevHTMLElement;
        globalThis.customElements = prevCustomElements;
    }
});
