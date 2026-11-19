import { downloadBlob } from '../js/download.js';

export async function openAgentToolbench(bench) {
    const existing = document.querySelector('#agent-toolbench');
    if (existing) { existing.showModal(); return; }
    const dialog = document.createElement('dialog');
    dialog.id = 'agent-toolbench';
    dialog.setAttribute('aria-labelledby', 'agent-toolbench-title');
    dialog.innerHTML = `<style>
        #agent-toolbench { width: min(960px, 94vw); max-height: 90vh; overflow: auto; background: var(--panel, #fffdf7); color: var(--ink, #18242b); border: 1px solid #cfc8b8; border-radius: 14px; padding: 22px; }
        #agent-toolbench::backdrop { background: #18242b88; }
        #agent-toolbench .bench-grid { display: grid; grid-template-columns: minmax(130px, 1fr) minmax(0, 3fr); gap: 16px; }
        #agent-toolbench label { display: grid; align-content: start; gap: 5px; margin-bottom: 10px; }
        #agent-toolbench input, #agent-toolbench textarea, #agent-toolbench select { box-sizing: border-box; width: 100%; padding: 8px; color: inherit; background: var(--paper, #f3efe4); border: 1px solid #cfc8b8; border-radius: 6px; }
        #agent-toolbench textarea { font: 13px/1.5 monospace; resize: vertical; }
        #agent-toolbench .bench-actions { display: flex; gap: 8px; flex-wrap: wrap; margin: 12px 0; }
        #agent-toolbench button { padding: 7px 12px; cursor: pointer; }
        #agent-toolbench .bench-result { white-space: pre-wrap; overflow-wrap: anywhere; }
        @media(max-width: 600px) { #agent-toolbench .bench-grid { grid-template-columns: 1fr; } }
    </style>
    <h2 id="agent-toolbench-title">Agent Toolbench</h2>
    <p>Create tools together with Meme. JavaScript runs with this page’s access to browser data and network endpoints. Disk and script tools start as mocks.</p>
    <p>Export your workspace data and these tools before experimenting. Tool exports are separate from task backups.</p>
    <div class="bench-actions"><button data-action="new">New tool</button><button data-action="import">Import JavaScript</button><button data-action="export">Export JavaScript</button><button data-action="close">Close</button><input type="file" multiple accept=".js,.json,text/javascript,application/json" hidden></div>
    <div class="bench-grid"><label>Saved tools<select class="bench-list" size="12"></select></label>
    <form><label>Tool name<input name="toolName" pattern="[A-Za-z][A-Za-z0-9_]{0,63}" maxlength="64" required></label>
    <label>Description<input name="toolDescription" required></label>
    <label>Arguments (JSON Schema)<textarea name="toolSignature" rows="6" spellcheck="false" required></textarea></label>
    <label>JavaScript function · (args, api)<textarea name="toolCode" rows="12" spellcheck="false" required></textarea></label>
    <div class="bench-actions"><button type="submit">Save tool</button><button type="button" data-action="delete">Delete tool</button></div>
    <label>Test arguments (JSON)<textarea class="bench-args" rows="3" spellcheck="false">{}</textarea></label><button type="button" data-action="test">Run tool</button></form></div>
    <p class="bench-status" role="status" aria-live="polite"></p><pre class="bench-result"></pre>`;
    document.body.append(dialog);
    const form = dialog.querySelector('form');
    const list = dialog.querySelector('.bench-list');
    const status = dialog.querySelector('.bench-status');
    const result = dialog.querySelector('.bench-result');
    const fields = ['toolName', 'toolDescription', 'toolSignature', 'toolCode'];
    const load = row => {
        for (const key of fields) form.elements[key].value = key === 'toolSignature' ? JSON.stringify(row[key], null, 2) : row[key];
        list.value = row.toolName;
        result.textContent = '';
    };
    const refresh = () => {
        const selected = list.value;
        list.replaceChildren(...bench.list().map(row => new Option(row.toolName, row.toolName)));
        list.value = selected;
    };
    const run = async fn => { try { await fn(); } catch (error) { status.textContent = error.message; } };
    const read = () => Object.fromEntries(fields.map(key => [key, form.elements[key].value]));
    const save = async () => { const row = await bench.save(read()); refresh(); list.value = row.toolName; status.textContent = `Saved ${row.toolName}.`; return row; };
    form.addEventListener('submit', event => { event.preventDefault(); run(save); });
    list.addEventListener('change', () => load(bench.list().find(row => row.toolName === list.value)));
    dialog.querySelector('[data-action="new"]').onclick = () => load({ toolName: '', toolDescription: '', toolSignature: { type: 'object', properties: {}, additionalProperties: false }, toolCode: 'async (args, api) => {\n  return { message: "Hello" };\n}' });
    dialog.querySelector('[data-action="delete"]').onclick = () => run(async () => { await bench.remove(list.value); refresh(); dialog.querySelector('[data-action="new"]').click(); status.textContent = 'Tool deleted.'; });
    dialog.querySelector('[data-action="test"]').onclick = () => run(async () => { const row = await save(); const value = await bench.execute(row.toolName, JSON.parse(dialog.querySelector('.bench-args').value)); result.textContent = JSON.stringify(value, null, 2) ?? String(value); status.textContent = 'Tool finished.'; });
    dialog.querySelector('[data-action="export"]').onclick = () => downloadBlob(new Blob([bench.exportJavaScript()], { type: 'text/javascript' }), 'taskimatic-agent-tools.js');
    const input = dialog.querySelector('input[type="file"]');
    dialog.querySelector('[data-action="import"]').onclick = () => input.click();
    input.onchange = () => run(async () => { if (!input.files[0]) return; let imported = 0; for (const file of input.files) { const summary = await bench.importJavaScript(await file.text(), file.name); imported += summary.imported; } refresh(); status.textContent = `Imported ${imported} tools. Select one to edit.`; input.value = ''; });
    dialog.querySelector('[data-action="close"]').onclick = () => dialog.close();
    const off = bench.subscribe(refresh);
    dialog.addEventListener('close', () => { off(); dialog.remove(); }, { once: true });
    dialog.showModal();
    await run(async () => { await bench.ready; refresh(); const first = bench.list()[0]; if (first) load(first); else dialog.querySelector('[data-action="new"]').click(); });
}
