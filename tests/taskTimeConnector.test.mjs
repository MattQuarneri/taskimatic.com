import test from 'node:test';
import assert from 'node:assert/strict';

class Node {
    constructor(id = '') { this.id = id; this.children = []; this.style = {}; this.open = false; }
    appendChild(child) {
        child.remove();
        this.children.push(child);
        child.parent = this;
        return child;
    }
    remove() {
        if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1);
        this.parent = null;
    }
    attachShadow() { return this.shadowRoot = new Node(); }
    getElementById(id) {
        if (this.id === id) return this;
        for (const child of this.children) {
            const found = child.getElementById(id);
            if (found) return found;
        }
        return null;
    }
    querySelector(selector) { return this.getElementById(selector === 'style' ? 'style' : selector.slice(1)); }
    cloneNode() { return new Node(this.id); }
    showModal() { this.open = true; }
    close() { this.open = false; }
    getAttribute() { return null; }
}

test('connector keeps one calendar in its target before and after provider connections', async () => {
    const previous = globalThis.HTMLElement;
    globalThis.HTMLElement = Node;
    try {
        const { TaskTimeConnector } = await import('../js/taskTimeConnector.js');
        const connector = new TaskTimeConnector();
        const target = new Node();
        const second = new Node();
        const calendar = connector._calendar = new Node();
        connector.ownerDocument = { querySelector: () => target };
        connector.isConnected = true;
        connector.renderTarget = target;
        assert.equal(target.children[0], calendar);
        const schedule = { tasks: [{ id: 'one' }], segments: [] };
        connector.taskSchedule = schedule;
        assert.equal(calendar.taskSchedule, schedule);
        connector._updateButtons = () => {};
        connector._providers = { google: {auth: {isAuthenticated: async () => true}, calendar: {getEvents: async () => []}} };
        await connector.refreshStatus();
        assert.equal(target.children[0], calendar);
        assert.deepEqual(calendar.provider.sources, ['google', 'local']);
        connector.renderTarget = second;
        assert.equal(target.children.length, 0);
        assert.equal(second.children[0], calendar);
        connector.renderTarget = null;
        assert.equal(connector.children[0], calendar);
        assert.equal(calendar.taskSchedule, schedule);
    } finally { globalThis.HTMLElement = previous; }
});

test('visibility toggles only the selected connected calendar source', async () => {
    globalThis.HTMLElement ??= Node;
    const { TaskTimeConnector } = await import('../js/taskTimeConnector.js');
    const connector = new TaskTimeConnector();
    connector._calendar = new Node();
    connector._updateButtons = () => {};
    const source = { auth: { isAuthenticated: async () => true }, calendar: { getEvents: async () => [] } };
    connector._providers = { google: source, microsoft: source, apple: null };
    await connector.refreshStatus();
    connector._toggleVisibility('google');
    assert.deepEqual(connector._calendar.provider.sources, ['microsoft', 'local']);
    connector._toggleVisibility('apple');
    assert.deepEqual(connector._calendar.provider.sources, ['microsoft', 'local']);
    connector._toggleVisibility('google');
    assert.deepEqual(connector._calendar.provider.sources, ['google', 'microsoft', 'local']);
});

test('unified calendar namespaces collisions and routes writes to the original source', async () => {
    globalThis.HTMLElement ??= Node;
    const { unifiedCalendarProvider } = await import('../js/taskTimeConnector.js');
    const writes = [];
    const source = name => ({calendar: {
        getEvents: async () => [{id: 'same', summary: name}],
        updateEvent: async (id, patch) => { writes.push([name, id, patch]); return {id, ...patch}; },
        deleteEvent: async id => writes.push([name, id]),
        newEvent: async event => ({id: 'created', ...event})
    }});
    const calendar = unifiedCalendarProvider({google: source('google'), microsoft: source('microsoft')});
    const events = await calendar.getEvents({});
    assert.notEqual(events[0].id, events[1].id);
    const updated = await calendar.updateEvent(events[1].id, {summary: 'Edited'});
    assert.equal(updated.id, events[1].id);
    await calendar.deleteEvent(events[0].id);
    assert.deepEqual(writes, [['microsoft', 'same', {summary: 'Edited'}], ['google', 'same']]);
    calendar.createSource = 'microsoft';
    assert.equal((await calendar.newEvent({summary: 'New'}))._source, 'microsoft');
});

test('a failed provider does not hide events from healthy sources or local tasks', async () => {
    globalThis.HTMLElement ??= Node;
    const { unifiedCalendarProvider } = await import('../js/taskTimeConnector.js');
    let message;
    const calendar = unifiedCalendarProvider({
        google: {getEvents: async () => { throw new Error('Expired'); }},
        apple: {getEvents: async () => [{id: 'a'}]}
    }, error => { message = error; });
    assert.equal((await calendar.getEvents({})).length, 1);
    assert.match(message, /google: Expired/);
    const offline = unifiedCalendarProvider({});
    assert.deepEqual(await offline.getEvents({}), []);
    assert.equal(offline.newEvent, undefined);
});

test('configured OAuth IDs take precedence and avoid the setup dialog', async () => {
    globalThis.HTMLElement ??= Node;
    const { TaskTimeConnector } = await import('../js/taskTimeConnector.js');
    const connector = new TaskTimeConnector();
    connector._authIDs = Promise.resolve({ google: { clientId: 'google-id' }, microsoft: { clientId: 'ms-id', tenantId: 'tenant' } });
    const calls = [];
    for (const platform of ['google', 'microsoft']) {
        connector._providers[platform] = { auth: { getClientId: async () => 'old', getTenantId: async () => 'old-tenant', connect: async args => calls.push(args) } };
    }
    connector.refreshStatus = async () => {};
    connector._notifyAuthChanged = () => {};
    connector._showOAuthPromptModal = () => { throw new Error('Unexpected setup dialog'); };
    await connector._startOAuthFlow('google');
    await connector._startOAuthFlow('microsoft');
    assert.deepEqual(calls, [{ clientId: 'google-id' }, { clientId: 'ms-id', tenantId: 'tenant' }]);
});

test('OAuth setup displays only the selected provider instructions', async () => {
    globalThis.HTMLElement ??= Node;
    const { TaskTimeConnector } = await import('../js/taskTimeConnector.js');
    const connector = new TaskTimeConnector();
    for (const id of ['oauthDialog', 'oauthDialogTitle', 'oauthClientIdInput', 'oauthTenantWrap', 'oauthTenantIdInput', 'oauthError', 'msSetupSteps', 'googleSetupSteps', 'msRedirectUri', 'msOpenPortalBtn', 'oauthForm']) connector.shadowRoot.appendChild(new Node(id));
    const previousWindow = globalThis.window;
    globalThis.window = { location: { origin: 'https://example.com', pathname: '/' } };
    try {
        connector._showOAuthPromptModal('google');
        assert.equal(connector.shadowRoot.getElementById('msSetupSteps').hidden, true);
        assert.equal(connector.shadowRoot.getElementById('googleSetupSteps').hidden, false);
        connector._showOAuthPromptModal('microsoft');
        assert.equal(connector.shadowRoot.getElementById('msSetupSteps').hidden, false);
        assert.equal(connector.shadowRoot.getElementById('googleSetupSteps').hidden, true);
    } finally { globalThis.window = previousWindow; }
});
