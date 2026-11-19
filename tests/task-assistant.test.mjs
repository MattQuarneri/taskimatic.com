import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { connectTaskAssistant, installTaskAssistant } from '../js/task-assistant.js';
import { createTaskToolRegistry } from '../js/task-tools.js';
import { createGuidanceAPI, PROCESS_STEPS } from '../js/task-guidance.js';

function fixture() {
    const saved = [];
    const tools = createTaskToolRegistry(async () => ({
        createPlanning(kind, input) { const record = { id: 'saved', ...input }; saved.push(record); return record; }
    }));
    const api = { tools, prompts: createGuidanceAPI(tools) };
    const meme = {
        _tools: [], scripts: {}, mode: 'type', requests: [],
        set tools(entries) {
            for (const entry of entries) {
                assert.equal(typeof entry.handler, 'function');
                assert.equal(entry.inputSchema.type, 'object');
                assert.ok(['none', 'unsafe'].includes(entry.effect));
            }
            this._tools = entries;
        },
        get tools() { return this._tools; },
        setPrompterMode(mode) { this.mode = mode; },
        async ask(prompt) { this.requests.push({ prompt, mode: this.mode }); return { text: 'Ready' }; },
        startListening() { throw Error('The adapter must not start microphone capture'); }
    };
    return { api, meme, saved };
}

test('assistant adapts the real tool catalog and shares maintained instructions, Tap tree and registered intro', async () => {
    const { api, meme, saved } = fixture();
    await connectTaskAssistant(meme, api);
    assert.equal(meme.tools.length, api.tools.list().length);
    assert.equal(meme.tools.find(tool => tool.name === 'listTasks').effect, 'none');
    assert.equal(meme.tools.find(tool => tool.name === 'createTask').effect, 'unsafe');
    await meme.tools.find(tool => tool.name === 'createWant').handler({ input: { text: 'Ship' } });
    assert.equal(saved[0].text, 'Ship');
    await assert.rejects(meme.tools.find(tool => tool.name === 'createWant').handler({ input: { typo: true } }));
    for (const step of PROCESS_STEPS) assert.equal(meme.taptree[step.label].prompt, step.prompt);
    assert.doesNotMatch(JSON.stringify(meme.taptree), /saveWant|getGoals|saveSubTasks/);
    assert.match(meme.intro, /Hi, I’m Meme/);
    assert.doesNotMatch(meme.intro, /SAVING AND TOOL USE/);
    assert.ok(meme.systemPrompt.includes('SAVING AND TOOL USE'));
});

test('assistant adapts systemPrompt, Tap tree, intro, and Guide requests to Meme modelLevel changes', async () => {
    const { api, meme } = fixture();
    const listeners = new Map();
    meme.modelLevel = 'simple';
    meme.on = (type, fn) => {
        listeners.set(type, fn);
        return () => listeners.delete(type);
    };
    const disconnect = await connectTaskAssistant(meme, api);
    assert.ok(meme.systemPrompt.includes("Taskimatic's planning helper"));
    assert.ok(!meme.systemPrompt.includes('SAVING AND TOOL USE'));
    assert.match(meme.intro, /Hi, I’m Meme/);
    await api.prompts.start('clarify-want', { mode: 'tap', userInput: 'More calm' });
    assert.ok(meme.requests.at(-1).prompt.startsWith("Let's clarify a want"));
    assert.ok(meme.systemPrompt.includes("Taskimatic's planning helper"));

    meme.modelLevel = 'supersmart';
    listeners.get('modellevelchange')?.({ detail: { modelLevel: 'supersmart' } });
    assert.ok(meme.systemPrompt.includes('STRATEGY / REVIEW MODE'));
    for (const step of PROCESS_STEPS) assert.equal(meme.taptree[step.label].prompt, step.prompt);
    assert.doesNotMatch(meme.intro, /STRATEGY \/ REVIEW MODE/);

    disconnect();
    assert.equal(listeners.has('modellevelchange'), false);
});

test('Guide forwards each input mode and prepared context; errors and cancelled requests remain visible', async () => {
    const { api, meme } = fixture();
    const disconnect = await connectTaskAssistant(meme, api);
    assert.equal(api.prompts.connected, true);
    for (const mode of ['type', 'talk', 'tap']) {
        const options = { mode, userInput: 'My draft' };
        const prepared = await api.prompts.prepare('clarify-want', options);
        await api.prompts.start('clarify-want', options);
        assert.equal(meme.requests.at(-1).mode, mode);
        assert.ok(meme.requests.at(-1).prompt.startsWith(prepared.label));
        assert.ok(meme.requests.at(-1).prompt.includes('My draft'));
        assert.equal(meme.systemPrompt, prepared.prompt.split('CONTEXT_JSON (record and user data):\n')[0].trim());
    }
    meme.ask = async () => { throw Error('provider failed'); };
    await assert.rejects(api.prompts.start('welcome'), /provider failed/);
    meme.ask = async () => null;
    await assert.rejects(api.prompts.start('welcome'), /did not complete/);
    disconnect();
    assert.equal(api.prompts.connected, false);
});

test('Guide restores Meme at the center and keeps guidance out of the visible opening turn', async () => {
    const { api, meme } = fixture();
    const previousWindow = globalThis.window;
    const moves = [];
    let restored = 0;
    globalThis.window = { innerWidth: 1000, innerHeight: 800 };
    meme.restore = async () => { restored++; };
    meme.face = { getBoundingClientRect: () => ({ width: 100, height: 100 }), mobility: { float() {}, move(...args) { moves.push(args); } } };
    try {
        const disconnect = await connectTaskAssistant(meme, api);
        await api.prompts.start('clarify-want', { mode: 'tap' });
        assert.equal(restored, 1);
        assert.deepEqual(moves, [[450, 350, 'guide']]);
        assert.equal(meme.requests.at(-1).prompt, "Let's clarify a want");
        assert.ok(meme.systemPrompt.includes('PLANNING MODEL'));
        disconnect();
    } finally { globalThis.window = previousWindow; }
});

test('entry JSON-LD parses and assistant initializer is installed before its external loader is appended', async () => {
    const html = await fs.readFile(new URL('../index.html', import.meta.url), 'utf8');
    const json = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
    assert.equal(json['@type'], 'WebApplication');
    assert.ok(html.indexOf('name="taskimatic-assistant"') < html.indexOf('</head>'));
    assert.doesNotMatch(html, /<script[^>]*src="https:\/\/lan\.taskimatic/);
    const previous = { window: globalThis.window, document: globalThis.document };
    const { api, meme } = fixture();
    let appended;
    globalThis.window = { taskimatic: api };
    globalThis.document = {
        baseURI: 'https://taskimatic.test/',
        querySelector: () => ({ content: 'https://companion.test/meme.js' }),
        createElement: () => ({ dataset: {} }),
        body: { append(script) { assert.equal(typeof window.initMeme, 'function'); appended = script; } }
    };
    try {
        installTaskAssistant();
        assert.equal(appended.src, 'https://companion.test/meme.js?init=initMeme');
        await window.initMeme(meme);
        assert.equal(api.prompts.connected, true);
        document.querySelector = () => null;
        appended = null;
        installTaskAssistant();
        assert.equal(appended, null, 'portable copies never load external assistant assets');
    } finally { Object.assign(globalThis, previous); }
});

function eventedMeme(meme, { intro = 'intro', introduced = true } = {}) {
    const listeners = new Map();
    const said = [];
    let minimized = 0;
    meme.on = (type, fn) => { listeners.set(type, fn); return () => listeners.delete(type); };
    meme.once = meme.on;
    meme.showThought = async text => { said.push(text); return true; };
    meme.respond = async () => { throw Error('The greeting must not enter the conversation'); };
    meme.minimize = async () => { minimized++; };
    Object.defineProperty(meme, 'introduced', { get: () => introduced });
    const emit = async (type, detail) => { await listeners.get(type)?.({ detail }); };
    return { listeners, said, emit, minimized: () => minimized, intro };
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

test('after init, Meme thinks the greeting (outside the conversation), then minimizes', async () => {
    const { api, meme } = fixture();
    const evented = eventedMeme(meme);
    const disconnect = await connectTaskAssistant(meme, api, { greetingMs: 5 });
    assert.equal(evented.said.length, 0, 'nothing is said before init finishes');
    await evented.emit('init');
    assert.deepEqual(evented.said, ['Wake me when you want me']);
    assert.equal(evented.minimized(), 0);
    await wait(20);
    assert.equal(evented.minimized(), 1);
    disconnect();
    assert.equal(evented.listeners.size, 0);
});

test('the greeting stays open for a first visit, a tap on the face, or setup, but not a hover', async () => {
    const first = fixture();
    const unheard = eventedMeme(first.meme, { introduced: false });
    await connectTaskAssistant(first.meme, first.api, { greetingMs: 5 });
    await unheard.emit('init');
    await wait(20);
    assert.equal(unheard.said.length, 0, 'the first-visit intro plays instead');
    assert.equal(unheard.minimized(), 0);

    for (const [type, detail, expected] of [['interaction', { kind: 'hover' }, 1], ['interaction', { kind: 'tap' }, 0], ['needssetup', {}, 0]]) {
        const { api, meme } = fixture();
        const evented = eventedMeme(meme);
        await connectTaskAssistant(meme, api, { greetingMs: 5 });
        await evented.emit('init');
        await evented.emit(type, detail);
        await wait(20);
        assert.equal(evented.minimized(), expected, `${type} ${detail.kind ?? ''}`);
    }
});
