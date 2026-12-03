import { AgentToolbench } from './agent-toolbench.js';
import { AgentRuns, registerAgentTools } from './agent-runs.js';
import { APP_VERSION, cloneValue } from './task-model.js';
import { analyticsFor } from './task-analytics.js';
import { WORKSPACE_COLLECTIONS } from './task-planning-model.js';
import { fileRepo } from './file-repo.js';
import { createTaskToolRegistry } from './task-tools.js';
import { createGuidanceAPI } from './task-guidance.js';

export function installTaskimaticAPI() {
    const apiManifest = Object.freeze({
        name: 'Taskimatic',
        version: APP_VERSION,
        description: 'JSON-friendly local task and time management API for people, browser automation, and MCP tools.',
        storage: 'OPFS with IndexedDB fallback',
        fileRepo: 'fileRepo.put(File), get(id), list(), exportZip(), importZip(Blob). File bytes are stored separately in OPFS; back them up as ZIP alongside workspace JSON.',
        dataModel: { schemaVersion: 4, collections: [...WORKSPACE_COLLECTIONS], relationships: { 'tasks.planId': 'Optional Plan ID', 'plans.goalId': 'Optional Goal ID', 'goals.wantId': 'Optional Want ID', 'plans.wantId': 'Optional Want ID', 'tasks.agentId': 'Optional named Agent ID' }, rollups: 'listPlans/listGoals/listWants expose derived effectiveAssociations; exports preserve own associations and parent links.' },
        methods: {
            renderTaskWorkArea: { input: 'taskId, {html, title?}', returns: 'Saved Work Area artifact (HTML, title, updatedAt)' },
            createAgent: { input: '{ name }', returns: 'Named Agent' },
            listAgents: { input: 'none', returns: 'Named Agent[]' },
            deleteAgent: { input: 'id; allowed only with no assigned tasks', returns: '{ id, deleted }' },
            createPlan: { input: '{ text, myThinking?, aiThinking?, goalId?, wantId?, associations? }', returns: 'Plan' },
            updatePlan: { input: 'id, { text?, myThinking?, aiThinking?, goalId?, wantId?, associations? }', returns: 'Plan' },
            listPlans: { input: '{ goalId?, wantId?, search?, association? }', returns: 'Plan[] with effectiveAssociations' },
            deletePlan: { input: 'id; keeps and unlinks tasks', returns: '{ id, deleted }' },
            createGoal: { input: '{ text, successCriteria?, targetDate?: "YYYY-MM-DD"|null, achieved?, notes?, wantId?, associations? }', returns: 'Goal' },
            updateGoal: { input: 'id, { text?, successCriteria?, targetDate?, achieved?, notes?, wantId?, associations? }', returns: 'Goal' },
            listGoals: { input: '{ wantId?, search?, association? }', returns: 'Goal[] with effectiveAssociations' },
            deleteGoal: { input: 'id; keeps and unlinks plans', returns: '{ id, deleted }' },
            createWant: { input: '{ text, notes?, associations? }', returns: 'Want' },
            updateWant: { input: 'id, { text?, notes?, associations? }', returns: 'Want' },
            listWants: { input: '{ search?, association? }', returns: 'Want[] with effectiveAssociations' },
            deleteWant: { input: 'id; keeps and unlinks goals and plans', returns: '{ id, deleted }' },
            createTask: { input: '{ text, notes?, prompts?, estimatedMinutes?: 10 | 30 | 60 | 90 | null, agentId?, planId?, today?, tabled?, associations?: [{ type, value }] }', returns: 'Task' },
            updateTask: { input: 'id, { text?, notes?, prompts?, estimatedMinutes?: 10 | 30 | 60 | 90 | null, agentId?, planId?, status?, today?, tabled?, associations? }', returns: 'Task' },
            listTasks: { input: '{ status?: "open"|"tabled"|"done"|"all", today?: boolean, planId?: string|null, agentId?: string|null, search?, association?: { type, value } }', returns: 'Task[]' },
            deleteTask: { input: 'id', returns: '{ id, deleted }' },
            startTimer: { input: 'id, actor?: "human"|"agent"', returns: 'Task' },
            stopTimer: { input: 'id, actor?: "human"|"agent"', returns: 'Task' },
            addAssociation: { input: 'id, { type, value }', returns: 'Task' },
            removeAssociation: { input: 'id, { type, value }', returns: 'Task' },
            getAnalytics: { input: '{ groupBy?, measure?: "time"|"tasks", days? }', returns: 'Analytics' },
            exportData: { input: 'none', returns: 'taskimatic export object' },
            importData: { input: 'export object|string, { strategy?: "merge"|"replace" }', returns: 'Import summary' },
            downloadApp: { input: 'none', returns: 'Download summary' }
        },
        tools: 'taskimatic.tools.list() returns JSON schemas; call(name, args) executes; forLoadTools() includes execute functions.',
        capabilities: 'taskimatic.getCapabilities() or tools.call("getCapabilities", {}) returns registered powers, app-only features, gaps, and tool wishlist; prompts.capabilities() also works without a connected model.',
        events: ['taskimatic:ready', 'taskimatic:change']
    });

    const getWorkspace = async () => {
        await customElements.whenDefined('task-workspace');
        const workspace = document.querySelector('task-workspace');
        if (!workspace) throw new Error(t('error.messages.taskimaticWorkspaceIsNotMounted'));
        await workspace.ready;
        await workspace.whenIdle?.();
        return workspace;
    };

    const tools = createTaskToolRegistry(getWorkspace);
    const prompts = createGuidanceAPI(tools, (name, detail) => document.dispatchEvent(new CustomEvent(name, { detail })));
    const agentTools = new AgentToolbench(tools, () => window.taskimatic);
    const agentRuns = new AgentRuns(new Proxy({}, { get: (_target, key) => window.taskimatic[key] }));
    window.taskimatic = Object.freeze({
        renderTaskWorkArea: (taskId, input) => tools.call('renderTaskWorkArea', { taskId, ...input }),
        appendTaskMessage: async (taskId, input) => (await getWorkspace()).appendTaskMessage(taskId, input),
        agentTools,
        agentRuns,
        tools,
        prompts,
        getCapabilities: () => tools.call('getCapabilities'),
        setTaskPriority: (id, priority) => tools.call('setTaskPriority', { id, priority }),
        updateSession: (id, sessionId, patch) => tools.call('updateSession', { id, sessionId, patch }),
        deleteSession: (id, sessionId) => tools.call('deleteSession', { id, sessionId }),
        createChild: (kind, id, input) => tools.call('createChild', { kind, id, input }),
        fileRepo,
        version: APP_VERSION,
        manifest: apiManifest,
        describe: () => cloneValue(apiManifest),
        createAgent: async input => (await getWorkspace()).createAgent(input),
        listAgents: async () => cloneValue((await getWorkspace()).agents),
        deleteAgent: async id => (await getWorkspace()).deleteAgent(id),
        createPlan: async input => (await getWorkspace()).createPlanning('plans', input),
        updatePlan: async (id, patch) => (await getWorkspace()).updatePlanning('plans', id, patch),
        listPlans: async (query = {}) => (await getWorkspace()).listPlanning('plans', query),
        deletePlan: async id => (await getWorkspace()).deletePlanning('plans', id),
        createGoal: async input => (await getWorkspace()).createPlanning('goals', input),
        updateGoal: async (id, patch) => (await getWorkspace()).updatePlanning('goals', id, patch),
        listGoals: async (query = {}) => (await getWorkspace()).listPlanning('goals', query),
        deleteGoal: async id => (await getWorkspace()).deletePlanning('goals', id),
        createWant: async input => (await getWorkspace()).createPlanning('wants', input),
        updateWant: async (id, patch) => (await getWorkspace()).updatePlanning('wants', id, patch),
        listWants: async (query = {}) => (await getWorkspace()).listPlanning('wants', query),
        deleteWant: async id => (await getWorkspace()).deletePlanning('wants', id),
        createTask: async (input) => (await getWorkspace()).createTask(input),
        updateTask: async (id, patch) => (await getWorkspace()).updateTask(id, patch),
        listTasks: async (query = {}) => (await getWorkspace()).listTasks(query),
        deleteTask: async (id) => (await getWorkspace()).deleteTask(id),
        startTimer: async (id, actor = 'human') => (await getWorkspace()).startTimer(id, actor),
        stopTimer: async (id, actor = 'human') => (await getWorkspace()).stopTimer(id, actor),
        addAssociation: async (id, association) => (await getWorkspace()).addAssociation(id, association),
        removeAssociation: async (id, association) => (await getWorkspace()).removeAssociation(id, association),
        getAnalytics: async (options = {}) => analyticsFor((await getWorkspace()).tasks, options),
        exportData: async () => (await getWorkspace()).exportData(),
        importData: async (input, options = {}) => (await getWorkspace()).importData(input, options),
        downloadApp: async () => (await getWorkspace()).downloadApp()
    });
    registerAgentTools(window.taskimatic, agentTools, agentRuns);
    let reconciliation = Promise.resolve();
    const reconcile = () => { reconciliation = reconciliation.then(() => agentRuns.reconcile()).catch(error => console.warn('Agent run recovery:', error)); };
    if (typeof document !== 'undefined') {
        getWorkspace().then(reconcile).catch(() => {});
        document.addEventListener('taskimatic:change', reconcile);
    }
}
