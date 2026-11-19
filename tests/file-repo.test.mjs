import test from 'node:test';
import assert from 'node:assert/strict';
import { FileRepo } from '../js/file-repo.js';
import { createZip, readZip } from '../js/file-zip.js';
import fs from 'node:fs';
import vm from 'node:vm';
import { normalizeTask, invalidateDurationCache } from '../js/task-model.js';
import { WORKSPACE_COLLECTIONS, normalizeWorkspaceSnapshot, validateWorkspaceLinks } from '../js/task-planning-model.js';
import { t } from './i18n-test-context.mjs';

function storage() {
    const missing = () => Object.assign(new Error('Missing'), {name: 'NotFoundError'});
    function directory() {
        const children = new Map();
        return {kind: 'directory', children,
            async getDirectoryHandle(name, options = {}) {
                if (!children.has(name)) {
                    if (!options.create) throw missing();
                    children.set(name, directory());
                }
                return children.get(name);
            },
            async getFileHandle(name, options = {}) {
                if (!children.has(name)) {
                    if (!options.create) throw missing();
                    let data = new Blob();
                    children.set(name, {kind: 'file', getFile: async () => data, createWritable: async () => {
                        let pending;
                        return {write: async value => { pending = value instanceof Blob ? value : new Blob([value]); },
                            close: async () => { data = pending; }, abort: async () => {}};
                    }});
                }
                return children.get(name);
            },
            async *[Symbol.asyncIterator]() { yield* children; }
        };
    }
    const root = directory();
    return {getDirectory: async () => root};
}
const sample = (name, text) => new File([text], name, {type: 'text/markdown'});

test('OPFS FileRepo persists bytes, deduplicates by content and reopens from a new instance', async () => {
    const backend = storage();
    const repo = new FileRepo(backend);
    const metadata = await repo.put(sample('日本語.md', '# Hello'));
    assert.match(metadata.id, /^[a-f0-9]{64}$/);
    assert.equal(metadata.name, '日本語.md');
    assert.equal(await (await new FileRepo(backend).get(metadata.id)).text(), '# Hello');
    assert.equal((await repo.put(sample('copy.md', '# Hello'))).id, metadata.id);
    assert.equal((await repo.list()).length, 1);
    await assert.rejects(repo.get('bad'), /Invalid/);
    await assert.rejects(repo.get('f'.repeat(64)), /missing.*ZIP/i);
});

test('FileRepo ZIP exports and restores names, binary bytes and stable association IDs', async () => {
    const repo = new FileRepo(storage());
    const first = await repo.put(sample('日本語.md', '# Hello'));
    const second = await repo.put(new File([new Uint8Array([0, 255, 0, 100])], 'image.bin', {type: 'application/octet-stream'}));
    const zip = await repo.exportZip();
    assert.equal(zip.type, 'application/zip');
    const restored = new FileRepo(storage());
    assert.deepEqual(await restored.importZip(zip), {imported: 2});
    assert.deepEqual(await restored.list(), await repo.list());
    assert.equal(await (await restored.get(first.id)).text(), '# Hello');
    assert.deepEqual(new Uint8Array(await (await restored.get(second.id)).arrayBuffer()), new Uint8Array([0, 255, 0, 100]));
    assert.deepEqual(await restored.importZip(zip), {imported: 2});
    assert.equal((await restored.list()).length, 2);
});

test('damaged backups are rejected before any repository files are imported', async () => {
    const repo = new FileRepo(storage());
    const record = await repo.put(sample('note.md', '# Hello'));
    const entries = await readZip(await repo.exportZip());
    entries.set(`files/${record.id}`, new Blob(['damaged']));
    const damaged = await createZip([...entries].map(([name, data]) => ({name, data})));
    const restored = new FileRepo(storage());
    await assert.rejects(restored.importZip(damaged), /damaged/);
    assert.deepEqual(await restored.list(), []);
    await assert.rejects(restored.importZip(await createZip([{name: 'other.txt', data: new Blob(['hi'])}])), /FileRepo ZIP/);
});

test('ZIP parser rejects bad CRC, truncated archives and unsafe paths', async () => {
    const archive = await createZip([{name: 'hello.txt', data: new Blob(['hello'])}]);
    const bytes = new Uint8Array(await archive.arrayBuffer());
    bytes[30 + 'hello.txt'.length] ^= 1;
    await assert.rejects(readZip(new Blob([bytes])), /Invalid/);
    await assert.rejects(readZip(archive.slice(0, -5)), /Invalid/);
    await assert.rejects(readZip(new Blob([''])), /Invalid/);
    await assert.rejects(readZip(await createZip([{name: '../outside.txt', data: new Blob(['x'])}])), /Invalid/);
});

test('ZIP parser reads a DEFLATE archive produced by Python zipfile', async () => {
    const fixture = 'UEsDBBQAAAAIAFNaWl2FEUoNDQAAAAsAAAAJAAAAaGVsbG8udHh0y0jNyclXKM8vykkBAFBLAQIUAxQAAAAIAFNaWl2FEUoNDQAAAAsAAAAJAAAAAAAAAAAAAACAAQAAAABoZWxsby50eHRQSwUGAAAAAAEAAQA3AAAANAAAAAAA';
    const entries = await readZip(new Blob([Buffer.from(fixture, 'base64')]));
    assert.equal(await entries.get('hello.txt').text(), 'hello world');
});

function workspaceFor(repo, downloads = []) {
    const source = fs.readFileSync(new URL('../webcomp/task-workspace.js', import.meta.url), 'utf8');
    const Workspace = vm.runInNewContext(source.slice(source.indexOf('class TaskWorkspace'), source.indexOf('export {')) + '\nTaskWorkspace', {
        HTMLElement: class {}, Blob, Uint8Array, fileRepo: repo, createZip, readZip, setTimeout, clearTimeout,
        WORKSPACE_COLLECTIONS, normalizeWorkspaceSnapshot, validateWorkspaceLinks, normalizeTask,
        invalidateDurationCache, t,
        navigator: {storage: repo.storage}, downloadBlob: (blob, name) => downloads.push({blob, name})
    });
    const workspace = Object.create(Workspace.prototype);
    Object.assign(workspace, Object.fromEntries(WORKSPACE_COLLECTIONS.map(kind => [kind, []])));
    workspace.ready = Promise.resolve();
    workspace.repository = {replaceWorkspace: async snapshot => { workspace.saved = snapshot; }};
    workspace.renderAll = workspace.emitChange = workspace.toast = () => {};
    workspace.querySelector = () => null;
    return workspace;
}

test('combined data ZIP round-trips records, attachment IDs, filenames and binary bytes into an empty repo', async () => {
    const repo = new FileRepo(storage());
    const bytes = new Uint8Array([0, 255, 1, 42]);
    const record = await repo.put(new File([bytes], '日本語.bin'));
    const snapshot = {tasks: [{id: 'task-1', text: 'Attached task', associations: [{type: 'file', value: `opfs:${record.id}`}]}]};
    const downloads = [];
    const original = workspaceFor(repo, downloads);
    original.exportData = () => snapshot;
    let backups = 0;
    original.querySelector = () => ({recordBackup: () => backups++});
    await original.downloadData(true);
    assert.match(downloads[0].name, /\.zip$/);
    const entries = await readZip(downloads[0].blob);
    assert.deepEqual(JSON.parse(await entries.get('taskimatic-data.json').text()), snapshot);
    assert.ok(entries.has('taskimatic-files.zip'));
    const restoredRepo = new FileRepo(storage());
    const restored = workspaceFor(restoredRepo);
    await restored.importDataFile(downloads[0].blob);
    assert.equal(restored.tasks[0].id, 'task-1');
    assert.equal(restored.tasks[0].associations[0].value, `opfs:${record.id}`);
    assert.equal((await restoredRepo.list())[0].name, '日本語.bin');
    assert.deepEqual(new Uint8Array(await (await restoredRepo.get(record.id)).arrayBuffer()), bytes);
    assert.equal(backups, 1);
    await original.downloadData();
    assert.match(downloads[1].name, /\.json$/);
    assert.deepEqual(JSON.parse(await downloads[1].blob.text()), snapshot);
});

test('combined import rejects invalid records or damaged attachments before changing workspace data', async () => {
    const repo = new FileRepo(storage());
    const record = await repo.put(sample('note.md', '# Hello'));
    const nested = await readZip(await repo.exportZip());
    nested.set(`files/${record.id}`, new Blob(['bad']));
    const damaged = await createZip([...nested].map(([name, data]) => ({name, data})));
    const restoredRepo = new FileRepo(storage());
    const workspace = workspaceFor(restoredRepo);
    const backup = (data, files) => createZip([
        {name: 'taskimatic-data.json', data: new Blob([JSON.stringify(data)])},
        {name: 'taskimatic-files.zip', data: files}
    ]);
    await assert.rejects(workspace.importDataFile(await backup({tasks: [{id: 'a', text: 'Invalid plan', planId: 'missing'}]}, await repo.exportZip())), /Plan not found/);
    await assert.rejects(workspace.importDataFile(await backup({tasks: []}, damaged)), /damaged/);
    await assert.rejects(workspace.importDataFile(await repo.exportZip()), /Taskimatic data ZIP/);
    assert.equal(workspace.saved, undefined);
    assert.deepEqual(await restoredRepo.list(), []);
});

test('import picker accepts JSON and ZIP with an empty or populated repository; export offers a format choice', async () => {
    const repo = new FileRepo(storage());
    const workspace = workspaceFor(repo);
    const input = {click() { this.clicked = true; }};
    const checkbox = {checked: true};
    const hint = {};
    const dialog = {querySelector: selector => selector === '.include-associated-files' ? checkbox : hint,
        showModal() { this.open = true; }};
    workspace.querySelector = selector => selector === '.import-input' ? input : dialog;
    await workspace.requestDataTransfer('import');
    assert.equal(dialog.open, undefined);
    assert.equal(input.clicked, true);
    assert.equal(input.accept, '.json,application/json,.zip,application/zip');
    input.clicked = false;
    await repo.put(sample('note.md', 'hello'));
    await workspace.requestDataTransfer('import');
    assert.equal(dialog.open, undefined);
    assert.equal(input.clicked, true);
    assert.equal(input.accept, '.json,application/json,.zip,application/zip');
    await workspace.requestDataTransfer('export');
    assert.equal(dialog.open, true);
    assert.equal(workspace.dataTransferAction, 'export');
    assert.equal(checkbox.checked, false);
    assert.equal(checkbox.disabled, false);
    assert.equal(hint.textContent, 'a JSON data file will be used');
});

test('JSON file import restores workspace records without repository files', async () => {
    const repo = new FileRepo(storage());
    const workspace = workspaceFor(repo);
    await workspace.importDataFile(new Blob([JSON.stringify({tasks: [{id: 'json-task', text: 'From JSON'}]})]));
    assert.equal(workspace.tasks[0].id, 'json-task');
    assert.deepEqual(await repo.list(), []);
});

test('unreadable cloud files time out before any import and a local retry succeeds', async () => {
    const workspace = workspaceFor(new FileRepo(storage()));
    let finishRead;
    const pending = new Promise(resolve => { finishRead = resolve; });
    await assert.rejects(workspace.readImportFile({arrayBuffer: () => pending}, 5), /download it fully in Finder/);
    finishRead(await new Blob(['{"tasks":[{"id":"late","text":"Late read"}]}']).arrayBuffer());
    assert.equal(workspace.saved, undefined);
    await workspace.importDataFile(new Blob(['{"tasks":[{"id":"retry","text":"Local retry"}]}']));
    assert.deepEqual(Array.from(workspace.tasks, task => task.id), ['retry']);
});
