import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentRuns } from '../js/agent-runs.js';
import { normalizeTask } from '../js/task-model.js';
import { createTaskToolRegistry } from '../js/task-tools.js';
import { AgentToolbench, normalizeAgentTool } from '../js/agent-toolbench.js';

function fixture() {
    const tasks = [normalizeTask({ id: 'task', text: 'Build', prompts: 'Implement', agentContext: 'Context', agentTools: ['example'], agentCriteria: 'Test it' })];
    const api = {
        appendTaskMessage: async (id, input) => { const message = { id: `message_${tasks[0].agentMessages.length}`, createdAt: new Date().toISOString(), ...input }; tasks.find(t => t.id === id).agentMessages.push(message); return message; },
        listTasks: async () => structuredClone(tasks),
        createAgent: async ({ name }) => ({ id: 'agent', name }),
        updateTask: async (id, patch) => { const task = tasks.find(t => t.id === id); Object.assign(task, structuredClone(patch)); if (patch.status === 'done') task.activeTimers.agent = null; return structuredClone(task); },
        startTimer: async id => { tasks.find(t => t.id === id).activeTimers.agent = new Date().toISOString(); },
        stopTimer: async id => { tasks.find(t => t.id === id).activeTimers.agent = null; },
        tools: { list: () => [{ name: 'example', parameters: { type: 'object' }, annotations: {} }], call: async () => ({ ok: true }) }
    };
    return { api, tasks, runs: new AgentRuns(api) };
}

test('subagent assigns association and starts clock, returning before independent work completes', async () => {
    const { tasks, runs } = fixture();
    let resolve;
    let received;
    runs.setFactory(async config => { received = config; return { run: async () => new Promise(done => { resolve = done; }) }; });
    const run = await runs.start({ taskId: 'task' });
    const workerPromise = runs.active.get('task').promise;
    await Promise.resolve();
    assert.equal(run.status, 'running');
    assert.ok(tasks[0].activeTimers.agent);
    assert.equal(tasks[0].associations[0].type, 'agent');
    assert.deepEqual(received.tools.map(t => t.name), ['example']);
    assert.match(received.systemPrompt, /Test it/);
    resolve({ json: { completed: true, summary: 'Done', evidence: ['Check passed'] }, stopReason: 'end' });
    await workerPromise;
    assert.equal(tasks[0].status, 'done');
    assert.equal(tasks[0].activeTimers.agent, null);
    assert.equal(tasks[0].agentRun.status, 'completed');
});

test('mocks keep the task open for review, and failures stop the clock', async () => {
    for (const fail of [false, true]) {
        const { api, tasks, runs } = fixture();
        api.tools.call = async () => ({ mock: true, implemented: false });
        runs.setFactory(async ({ tools }) => ({ run: async () => {
            await tools[0].handler({});
            if (fail) throw new Error('provider unavailable');
            return { text: 'Mock response' };
        } }));
        await runs.start({ taskId: 'task' });
        await runs.active.get('task').promise;
        assert.equal(tasks[0].status, 'open');
        assert.equal(tasks[0].agentRun.status, fail ? 'failed' : 'review');
        assert.equal(tasks[0].activeTimers.agent, null);
    }
});

test('cancellation prevents later worker tool dispatch and ignores late model results', async () => {
    const { tasks, runs } = fixture();
    let resolve;
    let tools;
    runs.setFactory(async config => { tools = config.tools; return { run: async () => new Promise(done => { resolve = done; }) }; });
    await runs.start({ taskId: 'task' });
    const promise = runs.active.get('task').promise;
    await Promise.resolve();
    await runs.cancel('task');
    await assert.rejects(tools[0].handler({}), /stopped/);
    resolve({ text: 'Late completion' });
    await promise;
    assert.equal(tasks[0].status, 'open');
    assert.equal(tasks[0].agentRun.status, 'cancelled');
    assert.equal(tasks[0].activeTimers.agent, null);
});

test('duplicate dispatch, unsupported runtime, and iteration exhaustion do not leave a running clock', async () => {
    const { tasks, runs } = fixture();
    runs.setFactory(async () => { throw Error('unsupported'); });
    const first = runs.start({ taskId: 'task' });
    await assert.rejects(runs.start({ taskId: 'task' }), /already/);
    await first;
    await runs.active.get('task')?.promise;
    assert.equal(tasks[0].agentRun.status, 'failed');
    assert.equal(tasks[0].activeTimers.agent, null);
    runs.setFactory(async () => ({ run: async () => ({ stopReason: 'max_iterations' }) }));
    await runs.start({ taskId: 'task' });
    await runs.active.get('task')?.promise;
    assert.equal(tasks[0].status, 'open');
    assert.equal(tasks[0].agentRun.status, 'failed');
});

test('reloading recovers stale runs and new Agent fields survive normalization', async () => {
    const { tasks, runs } = fixture();
    tasks[0].agentRun = { id: 'old', status: 'running' };
    tasks[0].activeTimers.agent = new Date().toISOString();
    await runs.reconcile();
    assert.equal(tasks[0].agentRun.status, 'interrupted');
    assert.equal(tasks[0].activeTimers.agent, null);
    const restored = normalizeTask(JSON.parse(JSON.stringify(tasks[0])));
    assert.equal(restored.prompts, 'Implement');
    assert.equal(restored.agentContext, 'Context');
    assert.deepEqual(restored.agentTools, ['example']);
    assert.equal(restored.agentCriteria, 'Test it');
});

test('tool extensions refresh subscribers, replace handlers and protect built-ins', async () => {
    const registry = createTaskToolRegistry(async () => ({}));
    let updates = 0;
    registry.subscribe(() => updates++);
    const definition = { name: 'sample', description: 'Sample', parameters: { type: 'object' } };
    registry.upsert(definition, () => 1);
    assert.equal(await registry.call('sample'), 1);
    registry.upsert(definition, () => 2);
    assert.equal(await registry.call('sample'), 2);
    assert.throws(() => registry.upsert({ ...definition, name: 'updateTask' }, () => {}), /reserved/);
    registry.unregister('sample');
    await assert.rejects(registry.call('sample'), /Unknown/);
    assert.equal(updates, 3);
});

test('tool source validation never executes imported JavaScript', () => {
    const row = { toolName: 'sample', toolDescription: 'Sample', toolSignature: { type: 'object', properties: {} }, toolCode: '(() => { throw new Error("must not execute during save"); })()' };
    assert.equal(normalizeAgentTool(row).toolName, 'sample');
    assert.throws(() => normalizeAgentTool({ ...row, toolCode: 'async ( =>' }), SyntaxError);
    assert.throws(() => normalizeAgentTool({ ...row, toolName: '__initialized' }), /Tool name/);
});


test('a model reply without completion evidence leaves the task open for review', async () => {
    const { tasks, runs } = fixture();
    runs.setFactory(async () => ({ run: async () => ({ text: 'I cannot access that file.' }) }));
    await runs.start({ taskId: 'task' });
    await runs.active.get('task')?.promise;
    assert.equal(tasks[0].status, 'open');
    assert.equal(tasks[0].agentRun.status, 'review');
    assert.equal(tasks[0].activeTimers.agent, null);
});


test('manual completion reconciles to completed without overwriting it as interrupted', async () => {
    const { tasks, runs } = fixture();
    let resolve;
    runs.setFactory(async () => ({ run: async () => new Promise(done => { resolve = done; }) }));
    await runs.start({ taskId: 'task' });
    const promise = runs.active.get('task').promise;
    await Promise.resolve();
    tasks[0].status = 'done';
    await runs.reconcile();
    assert.equal(tasks[0].agentRun.status, 'completed');
    assert.equal(tasks[0].activeTimers.agent, null);
    resolve({ text: 'Late completion' });
    await promise;
});

test('standalone JavaScript imports infer names and preserve function source without execution', async () => {
    const bench = Object.create(AgentToolbench.prototype);
    const saved = [];
    Object.assign(bench, { ready: Promise.resolve(), registry: { list: () => [] }, records: new Map(), save: async row => { saved.push(normalizeAgentTool(row)); } });
    for (const source of ['export default async (args) => args', 'export const echo = async (args) => args;', 'export async function echo(args) { return args; }']) {
        assert.deepEqual(await bench.importJavaScript(source, 'echo.js'), { imported: 1 });
        assert.equal(saved.at(-1).toolName, 'echo');
        assert.equal(typeof new Function(`return (${saved.at(-1).toolCode})`)(), 'function');
    }
});


test('a second tab cannot dispatch or recover a worker owned by the first tab', async () => {
    const { api, tasks, runs } = fixture();
    const held = new Set();
    const locks = { async request(name, options, fn) {
        if (held.has(name)) return fn(null);
        held.add(name);
        try { return await fn({ name }); } finally { held.delete(name); }
    } };
    runs.locks = locks;
    let resolve;
    const factory = async () => ({ run: async () => new Promise(done => { resolve = done; }) });
    runs.setFactory(factory);
    await runs.start({ taskId: 'task' });
    const promise = runs.active.get('task').promise;
    await Promise.resolve();
    const other = new AgentRuns(api);
    other.locks = locks;
    other.setFactory(factory);
    await assert.rejects(other.start({ taskId: 'task' }), /another tab/);
    await other.reconcile();
    assert.equal(tasks[0].agentRun.status, 'running');
    assert.ok(tasks[0].activeTimers.agent);
    await runs.cancel('task');
    resolve({ text: 'Late completion' });
    await promise;
});

test('manager follow-ups reach the same worker after its current turn and replies stay on the task', async () => {
    const { api, tasks, runs } = fixture();
    let resolveFirst;
    const prompts = [];
    runs.setFactory(async () => ({ run: async prompt => {
        prompts.push(prompt);
        if (prompts.length === 1) return new Promise(resolve => { resolveFirst = resolve; });
        return { json: { completed: true, summary: 'Updated chart', evidence: ['Chart saved'] } };
    } }));
    await runs.start({ taskId: 'task' });
    const promise = runs.active.get('task').promise;
    await Promise.resolve();
    const delivery = await runs.sendMessage({ taskId: 'task', message: 'Make the second slice blue.' });
    assert.equal(delivery.delivery, 'queued');
    resolveFirst({ text: 'First draft prepared.' });
    await promise;
    assert.equal(prompts.length, 2);
    assert.match(prompts[1], /Make the second slice blue/);
    assert.deepEqual(tasks[0].agentMessages.map(message => message.sender), ['manager', 'manager', 'subagent', 'subagent']);
    assert.equal(tasks[0].status, 'done');
});

test('messages sent to a stopped task are saved and included in its next run', async () => {
    const { tasks, runs } = fixture();
    assert.equal((await runs.sendMessage({ taskId: 'task', message: 'Use a purple background.' }, 'user')).delivery, 'saved');
    let prompt;
    runs.setFactory(async () => ({ run: async text => { prompt = text; return { text: 'Here is a draft.' }; } }));
    await runs.start({ taskId: 'task' });
    await runs.active.get('task').promise;
    assert.match(prompt, /user: Use a purple background/);
    assert.equal(tasks[0].agentMessages[0].sender, 'user');
});

test('workers receive task output and messaging tools without manual selection', async () => {
    const { api, tasks, runs } = fixture();
    const names = ['renderTaskWorkArea', 'getTaskWorkArea', 'listTaskMessages', 'sendAgentMessage'];
    api.tools.list = () => names.map(name => ({ name, parameters: { type: 'object', required: ['taskId'] }, annotations: {} }));
    const calls = [];
    api.tools.call = async (name, args) => { calls.push({ name, args }); return { saved: true }; };
    let config;
    runs.setFactory(async options => { config = options; return { run: async () => {
        await config.tools.find(tool => tool.name === 'renderTaskWorkArea').handler({ html: '<h1>Draft</h1>' });
        await config.tools.find(tool => tool.name === 'sendAgentMessage').handler({ message: 'The draft is ready.' });
        return { text: 'Ready for review.' };
    } }; });
    await runs.start({ taskId: 'task' });
    await runs.active.get('task').promise;
    assert.deepEqual(config.tools.map(tool => tool.name), names);
    assert.ok(config.tools.every(tool => !tool.inputSchema.required.includes('taskId')));
    assert.equal(calls[0].args.taskId, 'task');
    assert.equal(tasks[0].agentMessages.find(message => message.text === 'The draft is ready.').sender, 'subagent');
});
