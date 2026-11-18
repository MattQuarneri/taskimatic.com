import { guidanceSystemPrompt, guidanceTapTree, taskCapabilityReport } from './task-guidance.js';
import { gTools } from './gTools.js';

// CODE (Cognitive Operations Driving Execution) / FILES (Formalized Into Logical
// Encodings): self-knowledge is maintained in task-guidance.js and grounded in
// this connection's tool registry. The host's own powers are not Taskimatic tools.
// getCapabilities is the model-facing read-only route to the same report.
export function describeTaskAssistant(api) {
    return {
        ...taskCapabilityReport(api.tools),
        adapter: {
            source: 'js/task-assistant.js:connectTaskAssistant',
            toolBinding: 'Snapshot of tools.list() at connect; reconnect after registering extensions. Each handler revalidates through tools.call().',
            effects: 'Reads use none; all writes/downloads use unsafe. These are host policy declarations, not an authorization UI or undo system.',
            guidanceConnected: api.prompts.connected,
            connectionMeaning: 'Guide callback installed; does not establish provider health, successful setup, or speech availability.',
            lifecycle: 'Guide modes and requests forward to Meme. Null results and provider errors reject. This adapter does not wire durable runs, abort signals, timeouts, or retry/reconciliation.',
            runtime: 'Optional loader configured by index.html meta; not pinned here. Portable HTML omits it. Runtime internals and remote data handling require separate verification.'
        }
    };
}

// Keep the external companion optional: local tasks and the Guide work without it.
export async function connectTaskAssistant(meme, api, options = {}) {
    const explicitTier = options.modelLevel ?? options.modelTier;
    const resolveTier = (level = meme.modelLevel ?? meme.modelTier) => explicitTier ?? level ?? 'smart';
    const applyTier = level => {
        const tier = resolveTier(level);
        meme.systemPrompt = guidanceSystemPrompt(tier, api.tools);
        meme.taptree = guidanceTapTree(tier);
    };
    applyTier();
    const offModelLevel = meme.on?.('modellevelchange', event => applyTier(event?.detail?.modelLevel));
    meme.tools = api.tools.list().map(definition => ({
        ...definition,
        inputSchema: definition.parameters,
        effect: definition.annotations.readOnly ? 'none' : 'unsafe',
        handler: args => api.tools.call(definition.name, args)
    }));
    meme.scripts = {
        intro: async () => (await api.prompts.prepare('welcome', { mode: 'tap', modelTier: resolveTier() })).prompt
    };
    // Meme boot resolves this registered name after init completes.
    meme.intro = 'intro';
    meme.draggable = true;
    meme.tracking = true;
    meme.location = 'bottom-center';
    const disconnectPrompts = api.prompts.connect(async request => {
        // Select the composer; microphone capture still starts through Meme’s own controls.
        meme.setPrompterMode(request.mode);
        await meme.maximize?.();
        const result = await meme.ask(request.prompt);
        if (result == null) throw new Error('The assistant did not complete the request. Check its connection or setup and try again.');
        return result;
    }, { modelTier: () => resolveTier() });
    const cancelGreeting = greetThenMinimize(meme, options);
    return () => {
        cancelGreeting();
        offModelLevel?.();
        disconnectPrompts();
    };
}

export const ASSISTANT_GREETING = 'Wake me when you want me';

// On each load, once Meme's init is done: show Meme briefly with a short line, then tuck it
// into its dock. The line is a thought, not a reply, so Meme's Type/Talk/Tap quips still show
// afterwards. A first visit (the intro still to play, or setup still needed) stays open, and
// so does a visitor who taps Meme before the timer runs out.
function greetThenMinimize(meme, { greeting = ASSISTANT_GREETING, greetingMs = 3000 } = {}) {
    if (!greeting || typeof meme.once !== 'function' || typeof meme.showThought !== 'function') return () => {};
    let timer = null;
    let cancelled = false;
    const cancel = () => { cancelled = true; clearTimeout(timer); };
    const offs = ['intro', 'needssetup'].map(type => meme.on?.(type, cancel));
    // A tap or click on the face keeps Meme open; a mouse merely passing over it does not.
    offs.push(meme.on?.('interaction', event => { if (event?.detail?.kind !== 'hover') cancel(); }));
    offs.push(meme.once('init', async () => {
        if (cancelled || (meme.intro && !meme.introduced)) return;
        try {
            await meme.showThought(greeting); // false when a saved reply holds the bubble; still tuck away
            if (cancelled) return;
            timer = setTimeout(() => {
                if (!cancelled) Promise.resolve(meme.minimize()).catch(error => console.warn('Meme: could not minimize', error));
            }, greetingMs);
        } catch (error) {
            console.warn('Meme: greeting failed', error);
        }
    }));
    return () => { cancel(); offs.forEach(off => off?.()); };
}

export function installTaskAssistant() {
    if (typeof document === 'undefined') return;
    const source = document.querySelector('meta[name="taskimatic-assistant"]')?.content;
    if (!source) return; // Portable copies omit the external assistant.
    const api = window.taskimatic;
    if (api?.tools?.register) gTools.registerWith(api.tools);
    let loadError = null;
    window.initMeme = meme => connectTaskAssistant(meme, api);
    window.ensureTaskAssistant = () => {
        if (api.prompts.connected) return Promise.resolve();
        if (loadError) return Promise.reject(loadError);
        return new Promise((resolve, reject) => {
            const cleanup = () => {
                clearTimeout(timer);
                document.removeEventListener('taskimatic:guidance-connection', onConnection);
                document.removeEventListener('taskimatic:assistant-error', onError);
            };
            const onConnection = event => { if (event.detail?.connected) { cleanup(); resolve(); } };
            const onError = event => { cleanup(); reject(new Error(event.detail?.message || 'The assistant could not load.')); };
            const timer = setTimeout(() => { cleanup(); reject(new Error('The assistant is still loading. Try again in a moment.')); }, 15000);
            document.addEventListener('taskimatic:guidance-connection', onConnection);
            document.addEventListener('taskimatic:assistant-error', onError);
            if (api.prompts.connected) { cleanup(); resolve(); }
        });
    };
    const script = document.createElement('script');
    script.dataset.taskimaticAssistant = '';
    const url = new URL(source, document.baseURI);
    url.searchParams.set('init', 'initMeme');
    script.src = url.href;
    script.onerror = () => {
        loadError = new Error('The assistant could not load. You can continue without AI.');
        document.dispatchEvent(new CustomEvent('taskimatic:assistant-error', { detail: { message: loadError.message } }));
    };
    document.body.append(script);
}
