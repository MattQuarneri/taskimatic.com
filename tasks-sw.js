// Bump this version whenever index.html or one of its dependencies changes.
// Activate a complete shell immediately; existing pages keep their loaded code
// until refreshed, so updates don't require closing every Taskimatic tab.
const CACHE_PREFIX = 'taskimatic-tasks-shell-';
const CACHE_NAME = `${CACHE_PREFIX}v16`;
const SHELL_ASSETS = [
    './index.html',
    './css/tasks.css',
    './css/record-tabs.css',
    './css/lock-in-pill.css',
    './css/protect-modal.css',
    './js/download.js',
    './js/workspace-tabs.js',
    './js/offline.js',
    './js/portable-app.js',
    './js/tasks-app.js',
    './js/task-sync.js',
    './webcomp/task-sync-controls.js',
    './js/task-api.js',
    './js/task-tools.js',
    './js/agent-toolbench.js',
    './js/agent-runs.js',
    './webcomp/agent-toolbench.js',
    './webcomp/task-agent-panels.js',
    './js/task-guidance.js',
    './js/task-assistant.js',
    './js/taskTimeConnector.js',
    './js/calendarUI.js',
    './js/gTools.js',
    './js/msTools.js',
    './js/appleTools.js',
    './webcomp/task-guide.js',
    './js/task-model.js',
    './js/today-time-model.js',
    './js/file-associations.js',
    './js/fit-textarea.js',
    './js/file-repo.js',
    './js/file-zip.js',
    './webcomp/floating-file-view.js',
    './webcomp/jsonmd.js',
    './js/task-repository.js',
    './js/task-analytics.js',
    './webcomp/task-item.js',
    './webcomp/today-time.js',
    './webcomp/planning-item.js',
    './webcomp/plan-item.js',
    './webcomp/goal-item.js',
    './webcomp/want-item.js',
    './webcomp/task-table.js',
    './webcomp/task-hierarchy-editor.js',
    './webcomp/lock-in-controls.js',
    './webcomp/task-sort-controls.js',
    './webcomp/task-workspace.js',
    './webcomp/dual-range-slider.js',
    './webcomp/task-visualization.js',
    './js/i18n.js',
    './data/i18n.json',
    './data/i18n/en.json',
    './data/i18n/zh.json',
    './data/i18n/es.json',
    './data/i18n/hi.json',
    './data/i18n/pt.json',
    './data/i18n/ja.json',
    './data/i18n/de.json',
    './data/i18n/fr.json',
    './data/i18n/ko.json',
    './data/i18n/it.json',
    './data/i18n/ru.json',
    './data/i18n/id.json',
    './data/i18n/uk.json',
    './data/i18n/tr.json',
    './data/i18n/nl.json',
    './data/i18n/la.json',
    './data/i18n/he.json',
    './data/i18n/ar.json',
    './webcomp/backuptracker.js',
    './webcomp/searcher-element.js',
    './webcomp/session-times.js',
    './js/task-planning-model.js',
    './js/workspace-live-model.js',
    './js/task-table-model.js',
    './tasks.webmanifest',
    './favicon.ico',
    './favicon-16x16.png',
    './favicon-32x32.png',
    './apple-touch-icon.png',
    './android-icon-144x144.png',
    './android-icon-192x192.png',
    './android-icon-512x512.png'
].map(path => new URL(path, self.location.href).href);
const SHELL_URLS = new Set(SHELL_ASSETS);
const PAGE_URL = new URL('./index.html', self.location.href).href;

self.addEventListener('install', event => {
    // addAll is atomic: a failed download never activates an incomplete shell.
    event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(
        SHELL_ASSETS.map(url => new Request(url, { cache: 'reload' }))
    )).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
    event.waitUntil((async () => {
        const names = await caches.keys();
        await Promise.all(names.filter(name => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
            .map(name => caches.delete(name)));
        await self.clients.claim();
    })());
});

self.addEventListener('fetch', event => {
    if (event.request.method !== 'GET') return;
    const url = new URL(event.request.url);
    // Only the task shell is cached; other pages, APIs and external links pass through.
    url.search = '';
    url.hash = '';
    if (!SHELL_URLS.has(url.href)) return;
    // Queries are ignored only for page navigation, never for scripts or other assets.
    const cacheKey = event.request.mode === 'navigate' && url.href === PAGE_URL
        ? PAGE_URL : event.request.url;
    event.respondWith((async () => {
        const cache = await caches.open(CACHE_NAME);
        return (await cache.match(cacheKey)) || fetch(event.request);
    })());
});
