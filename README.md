# taskimatic.com
the assets and services served by taskimatic.com

The task app uses browser-native ES modules; no build step or package installation is required.
Serve this directory over HTTP for development (for example, `python3 -m http.server 8765`).

- `index.html`: page metadata, accessible shell, and portable workspace seed.
- `css/tasks.css` and `css/protect-modal.css`: global workspace and Lock In styles.
- `webcomp/`: custom elements, with each component's template, styles, and event handling together. `task-workspace.js` coordinates the workspace and its views.
- `webcomp/plan-item.js`, `goal-item.js`, and `want-item.js`: dedicated planning cards. Each accepts `setData({ record, parents?, children?, associations?, catalog?, goalParents? })` and emits bubbling `planning-*` events. `planning-item.js` shares editing, associations, child links, and deletion behavior.
- `js/tasks-app.js`: startup and component registration after translations are ready.
- `js/task-model.js`: task normalization, shared formatting, and duration caching.
- `js/task-repository.js`: OPFS persistence, IndexedDB migration/fallback, and memory fallback.
- `js/task-analytics.js`: analytics and date windows.
- `js/task-api.js`: the public `window.taskimatic` API.
- `js/portable-app.js`: self-contained HTML exports, including styles, translations, scripts, and workspace data.
- `js/workspace-tabs.js` and `js/offline.js`: page navigation and offline/install setup.

Task cards show only task text while idle. Tap or click a card to reveal its
controls; tap or click outside to shrink it again. Keyboard focus also expands
a card, and leaving it with the keyboard shrinks it. The first tap reveals
controls without opening the phone keyboard. Cards stay expanded while either
the human or agent timer is running.

Run checks with `node --test tests/*.test.mjs`.
When adding an app dependency, include it in `tasks-sw.js` and bump the cache version.
Portable exports support static named imports, side-effect imports, and named exports.
Keep that module syntax for app dependencies and run the portable bundle test when changing imports.

The Today panel's `<today-time>` component accepts a `tasks` array and emits
`today-time-change` with `detail.tasks`, priority-ordered copies containing `color`
and `completesAt`. Completed and tabled tasks are excluded. It schedules estimates
from the current time (30 minutes for unestimated tasks), refreshes every minute,
and inserts a break after each 60 minutes of work, splitting long tasks as needed.
The inline break setting defaults to 5 minutes and is saved in browser storage;
0 disables breaks. Task cards accept a `backgroundColor` property for matching colors.

File associations are available on tasks, plans, goals, and wants. Click
**+ association**, choose **file**, then choose **Link** (the default) or **Local**.
Link accepts any absolute URL protocol, including `http:`, `https:`, and `file:`;
the browser handles protocols that cannot be previewed. Local opens a file picker
and stores the bytes in `taskimatic/FileRepo` in OPFS. The association stores a
content-based ID, filename, MIME type, and size. Filename pills open the floating
viewer; Markdown and JavaScript previews use JSONMD.

Use **Import data** or **Export data** to back up or restore the workspace.
When FileRepo contains files, a choice offers **Includes Associated Files**
(unchecked by default). Unchecked uses workspace JSON; checked uses a ZIP
containing `taskimatic-data.json` and `taskimatic-files.zip` (the FileRepo manifest
and bytes). ZIP imports merge records and files, preserving attachment IDs.
An empty FileRepo skips the choice and exports JSON; its import picker also
accepts ZIP so a fresh browser can restore a full backup. Workspace JSON and
portable HTML contain file references only, so use the combined ZIP when moving
uploaded files to another browser or origin.
Archive imports validate sizes, checksums, IDs, and paths before writing. ZIPs
use standard STORE entries and support DEFLATE on import (256 MB archive limit).
The programmatic API is `window.taskimatic.fileRepo` (`put`, `get`, `list`,
`exportZip`, `importZip`). OPFS requires HTTPS or localhost and browser support;
if unavailable, local file loading reports an error rather than silently using
session memory. Existing inline attachments remain readable.

## Agent tools

The assistant's CODE (Cognitive Operations Driving Execution) / FILES (Formalized
Into Logical Encodings) capability inventory lives in `js/task-guidance.js`.
It records first-person capabilities, exact tool names, app-only APIs, limits,
source references, and a prioritized tool wishlist with acceptance criteria.
`js/task-assistant.js` exports `describeTaskAssistant(api)` for the same inventory
plus bridge/lifecycle boundaries. These describe this app's powers, not those of
an external coding agent or all powers of the connected harness.

```js
// Model-facing discovery; safe to serialize and does not read task content.
const capabilities = await taskimatic.tools.call('getCapabilities', {});
// Equivalent convenience entry point:
await taskimatic.getCapabilities();
// Available without a model connection or workspace storage initialization:
taskimatic.prompts.capabilities();
```

All model tiers receive the capability boundary and discovery instructions.
The report checks the current registry; additional host tools are listed without
assuming they implement wishlist features. Reconnect the companion after adding
tools so its registered tool snapshot refreshes. Availability in this report
means registration, not a verified provider connection or launch readiness.
Taskimatic currently supports planning and authorized record management. Named
agents, prompts, assignments, and agent timers do not execute underlying tasks.
`launch-plan.md` tracks the remaining runtime, persistence, privacy, recovery,
and real-browser/model verification work.

The app entry point (`index.html` → `js/tasks-app.js`) installs
`window.taskimatic.tools`. It is available after the app module loads. Tool calls
wait for workspace storage to initialize. If loading your agent earlier, listen
for `taskimatic:ready`; for agents injected after startup, check
`window.taskimatic?.tools` first.

```js
const tools = window.taskimatic.tools;

// Each entry has name, description, parameters (JSON Schema), signature
// (the same schema), annotations, and execute(args) => Promise<JSON result>.
LoadTools(tools.forLoadTools());

// Or adapt these serializable definitions to your harness's expected format:
const definitions = tools.list();
const result = await tools.call('createTask', {
    input: { text: 'Document agent integration', today: true }
});
await tools.call('addTaskAssociation', {
    id: result.id,
    association: { type: 'project', value: 'Taskimatic' }
});
await tools.call('updateTask', {
    id: result.id, patch: { notes: 'Tools use the same workspace actions as the UI.' }
});
```

`LoadTools` is supplied by your agent harness; the example assumes it accepts an
array of these entries. Adapt `execute`, `signature`, or the array shape if its
contract differs. All calls take **one argument object**, and failures reject
with an Error. Definitions from `list()` can cross a JSON/message boundary;
functions from `forLoadTools()` stay in the page. Tool results are cloned.

The registry covers create/list/update/delete and add/remove associations for
Tasks, Plans, Goals, and Wants; linked child creation; named agents; task
priorities; human/agent timers; time-entry editing/deletion; analytics; workspace
export/import; and portable app downloads. `list()` is the authoritative catalog
of fields and signatures. Use list tools to obtain IDs. Parent links can be
cleared with null; update patches preserve omitted fields. `createChild` links
want → goal → plan → task; direct links also work through create/update tools.
Association edits affect own associations; planning list results also expose
`effectiveAssociations` derived from children.

`js/task-tools.js` defines schemas, descriptions, and dispatch. Task and planning
entity edit events use this registry, which delegates to the workspace's shared
validation, persistence, rendering, and change notifications. Existing positional
`window.taskimatic` API methods remain compatible. UI-only rendering context is
passed separately from tool arguments. Navigation, presentation settings, and
binary FileRepo operations remain outside the agent catalog; the existing
`taskimatic.fileRepo` API handles file bytes.

Add app-specific tools with `tools.register({ name, description, parameters },
execute)`, then reload the harness's tools. Names must be unique. Built-in schemas
use objects, arrays, required fields, types, enums, minimums, patterns, and string
minimum lengths; those schema constraints are validated before dispatch. Custom
tools should use that same subset or validate further inside `execute`.
`annotations.readOnly` and `annotations.destructive` describe built-in effects
for harness policy; the registry itself does not prompt for approval. It runs in
the page with the same local workspace access as the app.

## Guided planning and starter prompts

The **Guide** button opens a local wizard for Want → Goal → Plan → Task. It
welcomes empty workspaces once per browser, can be reopened at any time, previews
drafts before saving, and carries the saved parent into the next stage. Choosing
**Explore on my own** dismisses it. The four actions can also prepare a prompt
with the selected parent and current draft for an assistant.

The maintained starter templates are in `js/task-guidance.js`: `welcome`,
`conversation`, `clarify-want`, `clarify-goals`, `clarify-plans`, and `detail-tasks`.
Each process has shared planning instructions plus Type, Talk, or Tap guidance.
The default `smart` model tier uses detailed guidance for judgment and tradeoffs;
`small` uses a shorter checklist with concrete examples. The `simple` tier is
designed for very small browser models: a distilled prompt, one item at a time,
and a short instruction for the selected stage instead of the full playbook.
The optional `supersmart` tier layers a strategy/review modifier onto the same
smart prompt. It checks goal alignment, assumptions, competing commitments,
alternative approaches, and opportunities to simplify or test uncertainty.
Review recommendations are proposals; the shared tool and saving rules apply.
Select a tier explicitly for your harness; the app does not detect model
capabilities. For `simple`, supply only relevant records and tool definitions,
and validate tool calls in the harness. Prompt wording alone does not establish
a model's ability to use tools reliably.
Type is free-form text; Talk expects the harness's speech and walkie-talkie
features; Tap asks the harness for bounded choices with a custom-answer route.
The app does not supply a model, speech engine, or assistant input renderer.

```js
// Connect the Guide's “Send to assistant” action to your harness.
// Replace beginConversation with your harness's actual entry point.
const disconnect = taskimatic.prompts.connect(request => {
    return beginConversation({
        instructions: request.prompt,
        inputMode: request.mode
    });
});

// Trigger the same process from a harness Tap button.
await taskimatic.prompts.start('clarify-goals', {
    mode: 'tap', parentId: 'existing-want-id'
});

// Open-ended sessions and onboarding use the same planning principles.
const conversation = await taskimatic.prompts.prepare('conversation', {
    mode: 'talk', modelTier: 'simple',
    userInput: 'Help me make sense of what matters this week.'
});
// Use the shared smart instructions with deeper strategic review.
const review = await taskimatic.prompts.prepare('clarify-plans', {
    modelTier: 'supersmart', parentId: 'existing-goal-id',
    userInput: 'Review how we could reach this goal and recommend a simpler approach.'
});
// Load conversation.prompt into your harness; supply the tool registry separately.
// prepare() only returns data. start() hands it to the connected handler.
disconnect();
```

`taskimatic.prompts.list()` returns template IDs and labels; `get(id)` returns
process metadata; `prepare(id, {mode?, modelTier?, parentId?, userInput?})` returns
`{templateId, version, label, mode, modelTier, context, prompt}`. Defaults are Type
mode, the `smart` tier, no parent, and empty input. `modelTier` accepts `supersmart`,
`smart`, `small`, or `simple`; `start()` accepts the same options. A supplied parent
ID is resolved against the expected collection. The supersmart, smart, and small
tiers help select a parent when needed; all tiers support standalone records.
Preparing a prompt never mutates workspace records. `connect(handler)` returns
an unsubscribe function; `connected` reports availability. Connection changes
emit `taskimatic:guidance-connection` on document. `start()` rejects when no
handler is connected, and propagates handler errors. Connect the handler after
app startup (`taskimatic:ready`, or check `window.taskimatic` when injected late).

The portable draft skill is
[docs/skills/taskimatic-guide/SKILL.md](docs/skills/taskimatic-guide/SKILL.md).
It routes to these templates rather than duplicating their full text. Starter
prompts and the Guide currently use English; the agent can converse in the user's
language. Dependency instructions match the current picker: `dependent-task`
values use prerequisite task titles, while record IDs identify tool call targets.
Dependencies are descriptive associations, not enforced scheduling constraints.

## Built-in assistant connection

`js/task-assistant.js` connects the Meme companion after the local API is installed.
The `taskimatic-assistant` meta tag in the page head specifies its loader URL;
the installer defines the callback before loading that script. The companion gets
Taskimatic's validated tool catalog adapted to Meme's `handler` and `inputSchema`
contract. Read tools declare effect `none`; writes declare `unsafe` because this
app does not yet provide retry deduplication or compensating actions. This effect
metadata describes replay behavior; it is not an approval policy.

The assistant uses the same maintained planning instructions and process steps
as the Guide. Its registered `intro` script prepares the welcome template, and
Guide requests carry the prepared prompt and selected Type/Talk/Tap composer mode.
Selecting Talk does not call microphone capture; users start listening using
Meme's controls. Speech, model credentials, and model availability remain the
companion's responsibility. A missing loader leaves local planning usable.

Portable downloads intentionally omit the external assistant configuration,
loader, and mounted UI. They retain local planning, the guided form, copyable
prompts, and the public tools API for connecting a separately supplied harness.
The companion and a remote model are not bundled for offline execution.

Workspace mutations from UI handlers, compatibility API methods, and built-in
tools share one queue per mounted workspace. Reads through the public API and
read tools wait for already-queued writes; synchronous UI planning lists retain
their optimistic rendering behavior. Nested mutations use internal methods so
the queue cannot wait on itself. Completion/priority updates and human-timer
switches commit their related task records in one storage batch, with memory
published after save success. This queue does not resolve stale writes between
separate browser tabs, exactly-once retries, or a failed IndexedDB recovery copy
after an OPFS commit; these remain launch-readiness work.

### Calendar connector configuration

Set the public application settings in `authIDs.json`: `google.clientId`,
`microsoft.clientId`, `microsoft.tenantId` (or `common`), and `apple.proxyUrl`.
The connector loads this file when it starts and uses configured values before
previously saved values. When an ID or proxy is absent, the corresponding setup
field remains available. Configure the OAuth registrations and permitted site
origin/redirect URI with the providers; adding IDs alone does not register an app.
The Apple proxy handles authenticated iCloud requests and must be trusted. Users
can override the default proxy URL in the Apple connection dialog. See
`cloud.html` for self-hosting options and local AI connection guidance.
This file is served to browsers: do not put client secrets, access tokens, Apple
passwords, or other private credentials in it. Reload the page after changing it.

## Agent tasks and Agent Toolbench

A task's **Agent** tab retains the existing `prompts` text and adds `agentContext`,
`agentTools` (selected tool names), `agentCriteria`, and `agentRun` (last run ID,
status, timestamps, result and error). These fields travel with task JSON exports.
Use **Run agent**, or `taskimatic.tools.call('createSubagent', {taskId, name?})`,
to start an independent headless Meme conversation. This assigns a named agent,
adds an `agent` association, and starts the agent clock. `getSubagent({taskId})`
returns the saved outcome; `cancelSubagent({taskId})` stops a worker and its children.
Workers return `{completed, summary, evidence}` as JSON. A positive completion report
with evidence completes the task; mock results, blockers and replies without that
report leave it open with status `review`.
Failures, cancellation, completion and interrupted-page recovery stop the clock.
Workers run only while the page stays open, with limits of four concurrent workers,
three delegation levels, twelve model iterations and five minutes per run.
Reloading marks abandoned runs `interrupted`; it does not silently resume work.
Where Web Locks is available, a run holds a task lock so another tab cannot start
a duplicate worker or mark its live run interrupted. Use one tab in browsers
without Web Locks.
The Meme adapter uses the connected runtime's HeadlessAgent constructor and its
sibling `agent/core/agent-state-store.js`; compatible runtime hosting is required.

**Settings → Agent Tools** opens the **Agent Toolbench**. Its separate IndexedDB
`taskimatic-agent-tools` stores `toolName`, `toolDescription`, `toolSignature`
(a JSON Schema object), and `toolCode` (a function expression). For example:

```js
async (args, api) => {
    return { taskCount: (await api.listTasks()).length };
}
```

Functions receive an arguments object and `window.taskimatic`. The tool catalog
updates immediately when a tool is saved or deleted. Meme can inspect and edit
source through `listAgentTools`, `saveAgentTool`, and `deleteAgentTool`. The
Toolbench can run a tool with test arguments and import/export `.js` bundles.
An exported bundle is a JavaScript array of tool records, with source stored as
strings; importing validates syntax and metadata without executing that source.
You can also import a standalone function, an `export default` function, or a
single `const name = …` function export; then edit its description and argument
schema in the Toolbench. Imports merge by tool name. Built-in tool names cannot be replaced.

The initial `readDiskFile`, `writeDiskFile`, and `runScript` tools return
`{mock: true, implemented: false, ...}`. Replace their source with calls to your
own authenticated proxy as endpoints are implemented. No disk or shell access is
provided by these stubs. Browser JavaScript executes with page privileges: tool
selection is a model-facing catalog, not an isolation boundary. Endpoints must
enforce their own access rules. Cancellation blocks subsequent worker dispatches
and aborts model requests; arbitrary JavaScript already executing may continue.

Export both the workspace and the Toolbench before experimenting. Toolbench
exports are separate from workspace JSON, attachment ZIPs and portable HTML.
Restoring browser backups restores browser data; it cannot reverse changes a real
endpoint has already made to disk or another service.

Validation: run `node --test --import ./tests/i18n-test-context.mjs tests/*.test.mjs`.
Serve this directory and open `tests/agent-toolbench-browser.html` to exercise real
IndexedDB persistence, tool execution and import/export in an isolated test database.


### Work Area and Messaging

Each task's Agent tab includes **Work Area** and **Messaging** alongside Run,
Stop, and Toolbench. Both are saved on the task and included in workspace JSON
and portable exports; an older task starts with an empty artifact and conversation.

**Work Area** is the rendered artifact, separate from the final agent reply.
It accepts an HTML fragment or a complete document, including CSS and JavaScript,
for charts, pages, documents and interactive output. The preview runs scripts in
an iframe without parent-origin privileges. It offers editable HTML source,
Save and render, Reload preview, and Export HTML. The preview cannot directly
access `window.taskimatic`; use Taskimatic tools to persist or change app data.
Network requests from artifact JavaScript still depend on endpoint access rules.
Saving replaces the previous artifact; the HTML limit is 1,000,000 characters.

```js
await taskimatic.tools.call('renderTaskWorkArea', {
    taskId: 'task_…',
    title: 'Delivery chart',
    html: '<h1>Delivery</h1><div id="chart">…</div><style>/* … */</style>'
});
const artifact = await taskimatic.tools.call('getTaskWorkArea', {taskId: 'task_…'});
```

**Messaging** records the manager's assignment, the worker's visible replies,
explicit agent messages, user messages, and failure/cancellation notices with
sender, timestamp and run ID. It does not record hidden reasoning. A live worker
receives follow-up messages after its current model turn, using the same worker
conversation. Stopped workers retain messages for their next run; sending a
message does not start a run or reopen a completed task. Recent conversation
history (up to 40 messages / 50,000 characters) is supplied when restarting.
The full saved transcript remains available through `listTaskMessages`.

```js
await taskimatic.tools.call('sendAgentMessage', {
    taskId: 'task_…', message: 'Make the second slice blue and update the Work Area.'
});
const conversation = await taskimatic.tools.call('listTaskMessages', {taskId: 'task_…'});
```

Workers automatically receive these four artifact and messaging tools, in
addition to the task's selected tools. Their `taskId` defaults to the assigned
task. Workers write artifacts into their own Work Area; the manager can read
that output and its conversation by task ID. Explicit subagent messages and
final turn replies appear separately in Messaging. Follow-up processing is
bounded by the existing five-minute run deadline and a twelve-turn limit.
A model completion report remains separate from the rendered artifact; generating
HTML alone does not establish that its behavior has been verified.
