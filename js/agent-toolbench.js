import { validate } from './task-tools.js';

const NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
export function normalizeAgentTool(input) {
    if (!NAME.test(input?.toolName)) throw new TypeError('Tool name must start with a letter and contain only letters, numbers, or underscores (64 characters maximum).');
    const toolSignature = typeof input.toolSignature === 'string' ? JSON.parse(input.toolSignature) : input.toolSignature;
    if (toolSignature?.type !== 'object' || !toolSignature.properties || typeof toolSignature.properties !== 'object') throw new TypeError('Signature must be a JSON object schema with type "object" and properties.');
    const toolCode = String(input.toolCode || '');
    // Compile to validate syntax; saving and importing never execute the function.
    new Function(`"use strict"; return (${toolCode});`);
    return { toolName: input.toolName, toolDescription: String(input.toolDescription || ''), toolSignature: structuredClone(toolSignature), toolCode };
}

export const DEFAULT_AGENT_TOOLS = [
    ['readDiskFile', 'Read a file through a future machine proxy. Currently returns a mock; no disk access.', { path: { type: 'string', minLength: 1 } }],
    ['writeDiskFile', 'Write a file through a future machine proxy. Currently returns a mock; no file is written.', { path: { type: 'string', minLength: 1 }, content: { type: 'string' } }],
    ['runScript', 'Run a script through a future machine proxy. Currently returns a mock; nothing executes.', { script: { type: 'string', minLength: 1 }, cwd: { type: 'string' } }]
].map(([toolName, toolDescription, properties]) => ({ toolName, toolDescription,
    toolSignature: { type: 'object', properties, required: Object.keys(properties).filter(key => key !== 'cwd'), additionalProperties: false },
    toolCode: `async (args, api) => {\n  // Replace this mock with a call to your authenticated proxy endpoint.\n  return { mock: true, implemented: false, tool: ${JSON.stringify(toolName)}, arguments: args, message: "Proxy endpoint not implemented. No machine action occurred." };\n}`
}));

export class AgentToolbench {
    constructor(registry, getAPI, database = globalThis.indexedDB) {
        this.registry = registry;
        this.getAPI = getAPI;
        this.database = database;
        this.records = new Map();
        this.listeners = new Set();
        this.tail = Promise.resolve();
        this.ready = this.open();
        this.ready.catch(() => {});
    }
    async open() {
        if (!this.database) throw new Error('IndexedDB is required for Agent Tools.');
        this.db = await new Promise((resolve, reject) => {
            const request = this.database.open('taskimatic-agent-tools', 1);
            request.onupgradeneeded = () => request.result.createObjectStore('tools', { keyPath: 'toolName' });
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
            request.onblocked = () => reject(new Error('Close other Taskimatic tabs to upgrade Agent Tools storage.'));
        });
        this.db.onversionchange = () => this.db.close();
        const rows = await this.transaction('readonly', store => store.getAll());
        for (const row of rows) if (row.toolName !== '__initialized') this.bind(normalizeAgentTool(row));
        // Seed only once, so intentionally deleted stubs stay deleted.
        if (!rows.some(row => row.toolName === '__initialized')) {
            for (const row of DEFAULT_AGENT_TOOLS) if (!this.records.has(row.toolName)) {
                await this.transaction('readwrite', store => store.put(row));
                this.bind(row);
            }
            await this.transaction('readwrite', store => store.put({ toolName: '__initialized' }));
        }
        this.changed();
    }
    transaction(mode, operation) {
        return new Promise((resolve, reject) => {
            const tx = this.db.transaction('tools', mode);
            let request;
            try { request = operation(tx.objectStore('tools')); } catch (error) { reject(error); return; }
            tx.oncomplete = () => resolve(request?.result);
            tx.onerror = tx.onabort = () => reject(tx.error || new Error('Agent Tools storage failed.'));
        });
    }
    bind(row) {
        if (this.registry.list().some(tool => tool.name === row.toolName) && !this.records.has(row.toolName)) throw new Error(`Tool name is reserved: ${row.toolName}`);
        this.registry.upsert({ name: row.toolName, description: row.toolDescription, parameters: row.toolSignature }, args => this.execute(row.toolName, args));
        this.records.set(row.toolName, row);
    }
    list() { return structuredClone([...this.records.values()]); }
    subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
    changed() { for (const fn of this.listeners) fn(); }
    enqueue(fn) { const result = this.tail.then(() => this.ready).then(fn); this.tail = result.catch(() => {}); return result; }
    save(input) { return this.enqueue(async () => {
        const row = normalizeAgentTool(input);
        if (this.registry.list().some(tool => tool.name === row.toolName) && !this.records.has(row.toolName)) throw new Error(`Tool name is reserved: ${row.toolName}`);
        await this.transaction('readwrite', store => store.put(row));
        this.bind(row); this.changed(); return structuredClone(row);
    }); }
    remove(name) { return this.enqueue(async () => {
        if (!this.records.has(name)) throw new Error(`Unknown Agent Tool: ${name}`);
        await this.transaction('readwrite', store => store.delete(name));
        this.registry.unregister(name); this.records.delete(name); this.changed(); return { deleted: true, toolName: name };
    }); }
    async execute(name, args = {}, api = this.getAPI()) {
        await this.ready;
        const row = this.records.get(name);
        if (!row) throw new Error(`Unknown Agent Tool: ${name}`);
        validate(row.toolSignature, args);
        return new AsyncFunction('args', 'api', `"use strict"; return await (${row.toolCode})(args, api);`)(args, api);
    }
    exportJavaScript() { return `// Taskimatic Agent Toolbench. Importing does not execute this code.\n// taskimatic-agent-tools-v1\n${JSON.stringify(this.list(), null, 2)}\n`; }
    async importJavaScript(text, filename = 'importedTool.js') {
        await this.ready;
        const json = text.replace(/^\s*\/\/[^\n]*(?:\n|$)/gm, '').trim();
        let rows;
        try { rows = JSON.parse(json); } catch {
            let source = json.replace(/^export\s+default\s+/, '').replace(/^export\s+(?=(?:async\s+)?function)/, '').trim().replace(/;$/, '');
            const assignment = source.match(/^(?:export\s+)?(?:const|let|var)\s+([A-Za-z][A-Za-z0-9_]*)\s*=\s*([\s\S]+)$/);
            if (assignment) source = assignment[2].replace(/;$/, '');
            const name = assignment?.[1] || source.match(/^(?:async\s+)?function\s+([A-Za-z][A-Za-z0-9_]*)/)?.[1]
                || filename.replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9_]/g, '_');
            if (!/^(?:async\s+)?(?:function\b|\(?[\w\s,{}]*\)?\s*=>)/.test(source)) throw new Error('Import a Toolbench bundle or a single JavaScript function (optionally exported).');
            rows = [{ toolName: /^[A-Za-z]/.test(name) ? name.slice(0, 64) : `tool_${name}`.slice(0, 64), toolDescription: `Imported from ${filename}. Edit this description and argument schema.`, toolSignature: { type: 'object', properties: {}, additionalProperties: true }, toolCode: source }];
        }
        if (!Array.isArray(rows)) throw new Error('Expected an exported Agent Toolbench array.');
        const valid = rows.map(normalizeAgentTool);
        if (new Set(valid.map(row => row.toolName)).size !== valid.length) throw new Error('Duplicate tool names in import.');
        for (const row of valid) if (this.registry.list().some(tool => tool.name === row.toolName) && !this.records.has(row.toolName)) throw new Error(`Tool name is reserved: ${row.toolName}`);
        for (const row of valid) await this.save(row);
        return { imported: valid.length };
    }
}
