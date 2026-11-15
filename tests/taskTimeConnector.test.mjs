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

test('connector defaults to a modal and moves the connected body into an isolated target', async () => {
    const previous = globalThis.HTMLElement;
    globalThis.HTMLElement = Node;
    try {
        const { TaskTimeConnector } = await import('../js/taskTimeConnector.js');
        const connector = new TaskTimeConnector();
        const target = new Node();
        connector.ownerDocument = { createElement: () => new Node(), querySelector: () => target };
        const root = connector.shadowRoot;
        const dialog = root.appendChild(new Node('connectedDialog'));
        root.appendChild(new Node('style'));
        dialog.appendChild(new Node('connectedDialogTitle'));
        dialog.appendChild(new Node('connectedDialogBadge'));
        const body = dialog.appendChild(new Node('connectedBody'));
        const tabs = body.appendChild(new Node('tabs'));
        let renders = 0;
        connector._renderTabPanel = () => { renders++; };

        connector._openConnectedModal('google');
        assert.equal(dialog.open, true);
        assert.equal(body.parent, dialog);

        connector.renderTarget = target;
        assert.equal(dialog.open, false);
        assert.equal(target.children.length, 1);
        assert.equal(target.children[0].shadowRoot.getElementById('connectedBody'), body);
        assert.equal(body.getElementById('tabs'), tabs);
        assert.ok(target.children[0].shadowRoot.querySelector('style'));

        connector._openConnectedModal('microsoft');
        assert.equal(renders, 2);
        assert.equal(target.children.length, 1);
        assert.equal(connector._activeModalPlatform, 'microsoft');

        connector.renderTarget = null;
        assert.equal(dialog.open, true);
        assert.equal(body.parent, dialog);
        assert.equal(target.children.length, 0);

        connector.renderTarget = '#destination';
        assert.equal(target.children.length, 1);
        connector._restoreConnectedBody();
        assert.equal(target.children.length, 0);
        assert.equal(body.parent, dialog);
    } finally {
        if (previous === undefined) delete globalThis.HTMLElement;
        else globalThis.HTMLElement = previous;
    }
});
