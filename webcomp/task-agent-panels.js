import { downloadBlob } from '../js/download.js';

// The saved artifact is data; executable previews live in their own origin-isolated document.
export function workAreaDocument(html = '') {
    if (/<(?:!doctype|html)\b/i.test(html)) return html;
    return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>body { margin: 0; padding: 24px; font: 16px/1.5 system-ui, sans-serif; color: #18242b; } * { box-sizing: border-box; } img, svg, canvas { max-width: 100%; }</style></head><body><div id="work-area">${html}</div></body></html>`;
}

export async function openTaskAgentPanel(api, taskId, mode = 'work') {
    const id = mode === 'work' ? 'task-work-area' : 'task-agent-messaging';
    const previous = document.getElementById(id);
    if (previous) previous.close();
    const dialog = document.createElement('dialog');
    dialog.id = id;
    dialog.className = 'task-agent-panel';
    dialog.setAttribute('aria-labelledby', `${id}-title`);
    const label = mode === 'work' ? 'Work Area' : 'Messaging';
    dialog.innerHTML = `<style>
        .task-agent-panel { width: min(1100px, 95vw); max-height: 92vh; overflow: auto; box-sizing: border-box; padding: 22px; border: 1px solid var(--line, #cfc8b8); border-radius: 14px; background: var(--panel, #fffdf7); color: var(--ink, #18242b); }
        .task-agent-panel::backdrop { background: #18242b88; }
        .task-agent-panel .panel-header { display: flex; gap: 12px; align-items: start; justify-content: space-between; }
        .task-agent-panel h2 { margin: 0 0 6px; }
        .task-agent-panel .panel-task { margin: 0 0 16px; color: var(--muted, #697177); overflow-wrap: anywhere; }
        .task-agent-panel button { padding: 7px 12px; cursor: pointer; }
        .task-agent-panel .panel-actions { display: flex; flex-wrap: wrap; gap: 8px; margin: 10px 0; }
        .task-agent-panel label { display: grid; gap: 5px; margin: 10px 0; }
        .task-agent-panel textarea, .task-agent-panel input { box-sizing: border-box; width: 100%; padding: 10px; border: 1px solid var(--line, #cfc8b8); border-radius: 7px; background: var(--paper, #f3efe4); color: inherit; }
        .task-agent-panel textarea { min-height: 100px; resize: vertical; font: 14px/1.5 monospace; }
        .task-agent-panel iframe { display: block; width: 100%; height: 58vh; min-height: 280px; border: 1px solid var(--line, #cfc8b8); border-radius: 9px; background: white; }
        .task-agent-panel .message-list { display: grid; gap: 12px; max-height: 52vh; overflow: auto; padding: 2px; list-style: none; }
        .task-agent-panel .message-list li { padding: 12px 14px; border: 1px solid var(--line, #cfc8b8); border-radius: 9px; background: var(--paper, #f3efe4); }
        .task-agent-panel .message-list li[data-sender="subagent"] { border-left: 4px solid var(--blue, #315f91); }
        .task-agent-panel .message-list li[data-sender="manager"] { border-left: 4px solid var(--green, #28785c); }
        .task-agent-panel .message-meta { display: flex; flex-wrap: wrap; gap: 10px; align-items: baseline; font-size: 12px; color: var(--muted, #697177); }
        .task-agent-panel .message-text { white-space: pre-wrap; overflow-wrap: anywhere; margin: 8px 0 0; }
    </style>
    <div class="panel-header"><div><h2 id="${id}-title">${label}</h2><p class="panel-task"></p></div><button class="panel-close" type="button">Close</button></div>
    ${mode === 'work' ? `<p>The task’s rendered output, separate from its conversation and final response.</p>
    <p class="work-empty">No rendered work yet. Ask Meme or the task agent to render an artifact here.</p>
    <iframe title="Task Work Area preview" sandbox="allow-scripts" referrerpolicy="no-referrer"></iframe>
    <div class="panel-actions"><button class="work-refresh" type="button">Reload preview</button><button class="work-export" type="button">Export HTML</button></div>
    <details><summary>HTML source</summary><form class="work-source-form"><label>Artifact title<input class="work-title" maxlength="200"></label><label>HTML, CSS and JavaScript<textarea class="work-source" rows="12" maxlength="1000000" spellcheck="false"></textarea></label><button type="submit">Save and render</button></form></details>` : `<p>Meme’s assignments, agent replies, and follow-up messages stay with this task.</p>
    <ol class="message-list" role="log" aria-label="Task agent conversation" aria-live="polite"></ol>
    <p class="messages-empty">No messages yet. Run the agent to begin, or leave a message for its next run.</p>
    <form class="message-form"><label>Message to task agent<textarea class="message-input" maxlength="50000" rows="3" required></textarea></label><button type="submit">Send message</button></form>`}
    <p class="panel-status" role="status" aria-live="polite"></p>`;
    document.body.append(dialog);
    const status = dialog.querySelector('.panel-status');
    let lastHTML = null;
    let lastMessages = '';
    let dirty = false;
    let sequence = 0;
    let savedWork = null;
    const refresh = async () => {
        const current = ++sequence;
        const task = (await api.listTasks({ status: 'all' })).find(task => task.id === taskId);
        if (current !== sequence || !dialog.isConnected) return;
        if (!task) { status.textContent = 'This task no longer exists.'; return; }
        dialog.querySelector('.panel-task').textContent = task.text;
        if (mode === 'work') {
            savedWork = task.agentWorkArea;
            const html = savedWork?.html || '';
            dialog.querySelector('.work-empty').hidden = Boolean(html);
            if (lastHTML !== html) {
                dialog.querySelector('iframe').srcdoc = workAreaDocument(html);
                lastHTML = html;
            }
            if (!dirty) {
                dialog.querySelector('.work-source').value = html;
                dialog.querySelector('.work-title').value = savedWork?.title || '';
            }
        } else {
            const messages = task.agentMessages || [];
            const serialized = JSON.stringify(messages);
            if (lastMessages === serialized) return;
            lastMessages = serialized;
            const list = dialog.querySelector('.message-list');
            const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
            list.replaceChildren(...messages.map(message => {
                const item = document.createElement('li');
                item.dataset.sender = message.sender;
                const meta = document.createElement('div');
                meta.className = 'message-meta';
                const sender = document.createElement('strong');
                sender.textContent = { manager: 'Meme · Manager', subagent: 'Task agent', user: 'You', system: 'Run status' }[message.sender] || message.sender;
                const time = document.createElement('time');
                time.dateTime = message.createdAt;
                time.textContent = new Date(message.createdAt).toLocaleString();
                if (message.runId) time.title = message.runId;
                const text = document.createElement('p');
                text.className = 'message-text';
                text.textContent = message.text;
                meta.append(sender, time);
                item.append(meta, text);
                return item;
            }));
            dialog.querySelector('.messages-empty').hidden = messages.length > 0;
            if (atEnd) list.scrollTop = list.scrollHeight;
        }
    };
    const attempt = async fn => { try { await fn(); } catch (error) { status.textContent = error.message; } };
    if (mode === 'work') {
        dialog.querySelector('.work-source-form').addEventListener('input', () => { dirty = true; });
        dialog.querySelector('.work-source-form').addEventListener('submit', event => {
            event.preventDefault();
            attempt(async () => {
                await api.tools.call('renderTaskWorkArea', { taskId, title: dialog.querySelector('.work-title').value, html: dialog.querySelector('.work-source').value });
                dirty = false;
                await refresh();
                status.textContent = 'Work Area saved.';
            });
        });
        dialog.querySelector('.work-refresh').onclick = () => { dialog.querySelector('iframe').srcdoc = workAreaDocument(savedWork?.html || ''); };
        dialog.querySelector('.work-export').onclick = () => downloadBlob(new Blob([workAreaDocument(savedWork?.html || '')], { type: 'text/html;charset=utf-8' }), 'task-work-area.html');
    } else {
        const form = dialog.querySelector('.message-form');
        form.addEventListener('submit', event => {
            event.preventDefault();
            const input = dialog.querySelector('.message-input');
            const button = form.querySelector('button');
            const message = input.value;
            if (!message.trim() || button.disabled) return;
            button.disabled = true;
            attempt(async () => {
                try {
                    const sent = await api.agentRuns.sendMessage({ taskId, message }, 'user');
                    if (input.value === message) input.value = '';
                    status.textContent = sent.detail;
                    await refresh();
                } finally { button.disabled = false; }
            });
        });
    }
    const changed = event => {
        const record = event.detail?.record;
        if (!record || record.id === taskId) attempt(refresh);
    };
    document.addEventListener('taskimatic:change', changed);
    dialog.querySelector('.panel-close').onclick = () => dialog.close();
    dialog.addEventListener('close', () => { sequence++; document.removeEventListener('taskimatic:change', changed); dialog.remove(); }, { once: true });
    dialog.showModal();
    await attempt(refresh);
}
