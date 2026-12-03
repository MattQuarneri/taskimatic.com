import { uid, nowISO } from './task-model.js';

export class AgentRuns {
    constructor(api) { this.api = api; this.active = new Map(); this.factory = null; this.locks = globalThis.navigator?.locks; }
    setFactory(factory) { this.factory = factory; }
    async claim(taskId, state) {
        if (!this.locks) return;
        const acquired = await new Promise((resolve, reject) => {
            this.locks.request(`taskimatic-agent-run:${taskId}`, { ifAvailable: true }, lock => {
                if (!lock) { resolve(false); return; }
                return new Promise(release => { state.releaseLock = release; resolve(true); });
            }).catch(reject);
        });
        if (!acquired) throw new Error('This task has a running agent in another tab.');
    }
    async sendMessage({ taskId, message }, sender = 'manager', runId = null) {
        const saved = await this.api.appendTaskMessage(taskId, { text: message, sender, runId: runId || this.active.get(taskId)?.run?.id || null });
        const state = this.active.get(taskId);
        const queued = sender !== 'subagent' && state && !state.finishing && !state.controller.signal.aborted && state.acceptingMessages !== false;
        if (queued) state.inbox.push(saved);
        return { message: saved, delivery: queued ? 'queued' : 'saved', detail: queued ? 'The worker will read this after its current model turn.' : 'Saved to task messaging. Start the task agent to continue the conversation.' };
    }
    async start({ taskId, name, parentTaskId = null }, depth = 0) {
        if (!this.factory) throw new Error('Connect Meme before starting a subagent.');
        if (depth >= 3 || this.active.size >= 4) throw new Error('Subagent limit reached (4 concurrent runs, 3 levels).');
        if (this.active.has(taskId)) throw new Error('This task already has a running agent.');
        const state = { controller: new AbortController(), depth, parentTaskId, mock: false, finishing: false, inbox: [], acceptingMessages: true };
        this.active.set(taskId, state); // Reserve before the first await to prevent duplicate starts.
        try {
            await this.claim(taskId, state);
            const task = (await this.api.listTasks({ status: 'all' })).find(task => task.id === taskId);
            if (!task || task.status === 'done' || task.tabled) throw new Error('Choose an open, untabled task.');
            const agent = await this.api.createAgent({ name: name || `Meme: ${task.text.slice(0, 90)}` });
            const run = { id: uid('run'), parentTaskId, depth, status: 'running', startedAt: nowISO(), endedAt: null, result: '', error: '' };
            state.run = run;
            await this.api.updateTask(taskId, { agentId: agent.id, associations: [...task.associations.filter(a => a.type !== 'agent'), { type: 'agent', value: agent.name }], agentRun: run });
            await this.api.startTimer(taskId, 'agent');
            await this.api.appendTaskMessage(taskId, { sender: 'manager', runId: run.id, text: `Assignment: ${task.text}\n\n${task.prompts || 'Carry out the assigned task.'}\n\nContext:\n${task.agentContext || ''}\n\nCompletion criteria:\n${task.agentCriteria || 'Report completed work with evidence.'}`.slice(0, 50000) });
            // A returned run ID lets the coordinator keep working while the child runs.
            state.timeout = setTimeout(() => this.cancel(taskId, 'failed', 'Agent exceeded the five-minute run limit.').catch(console.warn), 5 * 60 * 1000);
            state.timeout.unref?.();
            state.promise = this.execute(taskId, task, state);
            state.promise.catch(() => {});
            return { taskId, parentTaskId, ...run };
        } catch (error) {
            if (state.run) { try { await this.finish(taskId, 'failed', '', error.message); } catch { /* Preserve the original failure; reload reconciliation repairs stale runs. */ } }
            state.releaseLock?.();
            this.active.delete(taskId); throw error;
        }
    }
    async execute(taskId, task, state) {
        try {
            const ownTools = ['renderTaskWorkArea', 'getTaskWorkArea', 'listTaskMessages', 'sendAgentMessage'];
            const allowed = new Set([...task.agentTools, ...ownTools]);
            const tools = this.api.tools.list().filter(tool => allowed.has(tool.name)).map(tool => ({
                ...tool, inputSchema: ownTools.includes(tool.name) ? { ...tool.parameters, required: (tool.parameters.required || []).filter(key => key !== 'taskId') } : tool.parameters, effect: tool.annotations.readOnly ? 'none' : 'unsafe',
                handler: async args => {
                    if (state.controller.signal.aborted) throw new Error('Agent run stopped.');
                    const current = (await this.api.listTasks({ status: 'all' })).find(t => t.id === taskId);
                    if (!current || current.status === 'done' || current.tabled) throw new Error('Task no longer available for agent work.');
                    if (ownTools.includes(tool.name)) args = { ...args, taskId: args.taskId || taskId };
                    if (tool.name === 'renderTaskWorkArea' && args.taskId !== taskId) throw new Error('Render this worker’s artifacts into its assigned task Work Area.');
                    const result = tool.name === 'sendAgentMessage'
                        ? await this.sendMessage(args, args.taskId === taskId ? 'subagent' : 'manager', state.run.id)
                        : tool.name === 'createSubagent'
                        ? await this.start({ ...args, parentTaskId: taskId }, state.depth + 1)
                        : await this.api.tools.call(tool.name, args);
                    if (result?.mock || result?.implemented === false) state.mock = true;
                    return result;
                }
            }));
            state.worker = await this.factory({ name: state.run.id, systemPrompt: `${task.prompts || 'Carry out the assigned task.'}\n\nCompletion criteria:\n${task.agentCriteria || 'Report what you accomplished and evidence. Never claim mock actions happened.'}\n\nYour task ID is ${taskId}. Use renderTaskWorkArea({html, title}) for rendered artifacts: charts, webpages, documents and interactive output. It accepts a free HTML div or a complete document with CSS and JavaScript. This persists the artifact separately from your final response. Use sendAgentMessage({message}) to speak to the managing agent and listTaskMessages({}) to read the task conversation; these tools default to your task. Get any needed clarification through messages. Do not treat merely rendering HTML as evidence that the artifact works.\n\nFinish with a JSON object: {"completed": boolean, "summary": string, "evidence": string[]}. Set completed true only when the completion criteria are met and evidence identifies actual results. Otherwise explain the blocker in summary.`, tools });
            if (state.controller.signal.aborted) return;
            const history = (task.agentMessages || []).slice(-40).map(message => `${message.sender}: ${message.text}`).join('\n\n').slice(-50000);
            let prompt = `Task: ${task.text}\n\nContext:\n${task.agentContext}\n\nPrevious task conversation:\n${history}`;
            let result;
            let rounds = 0;
            while (true) {
                if (++rounds > 12) throw new Error('Agent conversation reached its 12-turn limit.');
                result = await state.worker.run(prompt, { signal: state.controller.signal, maxIterations: 12, maxTokens: 4096 });
                if (state.controller.signal.aborted) return;
                if (result == null || result.error || result.aborted || (result.stopReason && result.stopReason !== 'end')) throw new Error(result?.error?.message || result?.error || 'Agent did not complete its request.');
                const reply = typeof result === 'string' ? result : result.text || (typeof result.message?.content === 'string' ? result.message.content : '') || (result.json ? JSON.stringify(result.json) : 'Agent finished its turn without a text reply.');
                await this.api.appendTaskMessage(taskId, { sender: 'subagent', runId: state.run.id, text: String(reply).slice(0, 50000) });
                if (state.controller.signal.aborted) return;
                if (!state.inbox.length) { state.acceptingMessages = false; break; }
                prompt = `New task messages from the managing agent or user:\n${state.inbox.splice(0).map(message => `${message.sender}: ${message.text}`).join('\n\n')}\n\nContinue the task using this follow-up. Update its Work Area as needed, then return your completion report.`;
            }
            let report = result.json || result;
            if (typeof report.completed !== 'boolean') {
                const text = typeof result === 'string' ? result : result.text || result.message?.content || '';
                try { report = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { report = {}; }
            }
            const completed = report.completed === true && Array.isArray(report.evidence) && report.evidence.some(item => typeof item === 'string' && item.trim());
            await this.finish(taskId, state.mock || !completed ? 'review' : 'completed', typeof result === 'string' ? result : JSON.stringify(result));
        } catch (error) {
            if (!state.controller.signal.aborted) await this.finish(taskId, 'failed', '', error.message);
        } finally {
            try { await state.worker?.dispose?.(); } catch { /* The task retains its run outcome. */ }
        }
    }
    async finish(taskId, status, result = '', error = '') {
        const state = this.active.get(taskId);
        if (!state || state.finishing) return;
        state.finishing = true;
        try {
            await this.api.stopTimer(taskId, 'agent');
            const run = { ...state.run, status, endedAt: nowISO(), result: result.slice(0, 50000), error };
            await this.api.updateTask(taskId, { agentRun: run, ...(status === 'completed' ? { status: 'done' } : {}) });
            clearTimeout(state.timeout);
            state.releaseLock?.();
            this.active.delete(taskId);
            if (status === 'failed' || status === 'cancelled') {
                await this.api.appendTaskMessage(taskId, { sender: 'system', runId: run.id, text: status === 'failed' ? `Agent failed: ${error}` : 'Agent run cancelled.' });
            }
            return run;
        } catch (error) { state.finishing = false; throw error; }
    }
    async cancel(taskId, status = 'cancelled', error = '') {
        const state = this.active.get(taskId);
        if (!state) throw new Error('No active subagent for this task.');
        state.controller.abort();
        for (const [childId, child] of this.active) if (child.parentTaskId === taskId) await this.cancel(childId);
        return this.finish(taskId, status, '', error);
    }
    async reconcile() {
        const tasks = await this.api.listTasks({ status: 'all' });
        const owned = new Set(this.active.keys());
        for (const [id, state] of this.active) {
            const task = tasks.find(task => task.id === id);
            if (!task) { state.controller.abort(); clearTimeout(state.timeout); state.releaseLock?.(); this.active.delete(id); }
            else if (!state.finishing && (task.status === 'done' || task.tabled)) await this.cancel(id, task.status === 'done' ? 'completed' : 'cancelled');
        }
        // A page reload loses workers; never present a stale run as still executing.
        for (const task of tasks) if (task.agentRun?.status === 'running' && !owned.has(task.id) && !this.active.has(task.id)) {
            const recover = async () => {
                await this.api.stopTimer(task.id, 'agent');
                await this.api.updateTask(task.id, { agentRun: { ...task.agentRun, status: 'interrupted', endedAt: nowISO(), error: 'The page closed or reloaded. Start a new run to continue.' } });
            };
            if (this.locks) await this.locks.request(`taskimatic-agent-run:${task.id}`, { ifAvailable: true }, lock => lock ? recover() : undefined);
            else await recover();
        }
    }
}

export function registerAgentTools(api, bench, runs) {
    const obj = properties => ({ type: 'object', properties, additionalProperties: false });
    const str = { type: 'string', minLength: 1 };
    const register = (name, description, parameters, execute, readOnly = false) => api.tools.register({ name, description, parameters, annotations: { readOnly } }, execute);
    register('listAgentTools', 'List editable Agent Toolbench source and signatures.', obj({}), async () => { await bench.ready; return bench.list(); }, true);
    register('saveAgentTool', 'Create or update executable browser JavaScript. Code is a function expression (args, api) => result. Signature is a JSON object schema. Saving does not run it.', { ...obj({ toolName: str, toolDescription: str, toolSignature: { type: 'object' }, toolCode: str }), required: ['toolName', 'toolDescription', 'toolSignature', 'toolCode'] }, args => bench.save(args));
    register('deleteAgentTool', 'Delete an editable Agent Toolbench tool.', { ...obj({ toolName: str }), required: ['toolName'] }, args => bench.remove(args.toolName));
    register('createSubagent', 'Start an independent Meme worker for an open task using its Agent prompt, context, tools and completion criteria. Assigns an Agent association and starts its agent clock. Returns immediately with a run ID. Mock actions require review; successful real runs complete the task.', { ...obj({ taskId: str, name: str }), required: ['taskId'] }, args => runs.start(args));
    register('cancelSubagent', 'Cancel a task worker and its children and stop their clocks. Already completed tool effects are retained.', { ...obj({ taskId: str }), required: ['taskId'] }, args => runs.cancel(args.taskId));
    register('sendAgentMessage', 'Send a task-bound message to its subagent. An active worker reads it after its current model turn. With no active worker, the message is saved for its next run. Replies are available through listTaskMessages.', { ...obj({ taskId: str, message: str }), required: ['taskId', 'message'] }, args => runs.sendMessage(args));
    register('getSubagent', 'Get a task worker’s saved status and result.', { ...obj({ taskId: str }), required: ['taskId'] }, async args => {
        const task = (await api.listTasks({ status: 'all' })).find(task => task.id === args.taskId);
        if (!task) throw new Error('Task not found.');
        return task.agentRun;
    }, true);
}
