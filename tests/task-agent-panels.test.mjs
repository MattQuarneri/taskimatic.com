import test from 'node:test';
import assert from 'node:assert/strict';
import { workAreaDocument } from '../webcomp/task-agent-panels.js';

test('Work Area accepts a free div with executable logic and complete HTML documents', () => {
    const fragment = '<h1>Chart</h1><script>document.querySelector("h1").textContent = "Updated";</script>';
    assert.ok(workAreaDocument(fragment).includes(`<div id="work-area">${fragment}</div>`));
    const document = '<!doctype html><html><head><title>Page</title></head><body>Hello</body></html>';
    assert.equal(workAreaDocument(document), document);
});
