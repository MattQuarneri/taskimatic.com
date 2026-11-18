import { installTaskSync } from './task-sync.js';
import { installTaskAssistant } from './task-assistant.js';
import { installBackupTracker } from '../webcomp/backuptracker.js';
import { installSearcherElement } from '../webcomp/searcher-element.js';
import { installSessionTimes } from '../webcomp/session-times.js';
import { installLockInControls } from '../webcomp/lock-in-controls.js';
import { formatDuration } from './task-model.js';
import { installTaskimaticAPI } from './task-api.js';
import { installTaskGuide } from '../webcomp/task-guide.js';
import '../webcomp/dual-range-slider.js';
import '../webcomp/task-sort-controls.js';
import '../webcomp/task-item.js';
import '../webcomp/today-time.js';
import '../webcomp/task-table.js';
import '../webcomp/task-hierarchy-editor.js';
import '../webcomp/task-visualization.js';
import '../webcomp/plan-item.js';
import '../webcomp/goal-item.js';
import '../webcomp/want-item.js';
import { TaskWorkspace } from '../webcomp/task-workspace.js';
import '../js/taskTimeConnector.js';
import { gTools } from './gTools.js';
import { msTools } from './msTools.js';
import { appleTools } from './appleTools.js';

await window.i18n.ready;
installLockInControls();
installSearcherElement();
installSessionTimes(formatDuration);
installBackupTracker();
customElements.define('task-workspace', TaskWorkspace);
const timesConnector = typeof document !== 'undefined' ? document.getElementById('times-connector') : null;
if (timesConnector) {
    timesConnector.providers = { google: gTools, microsoft: msTools, apple: appleTools };
    installTaskSync(timesConnector, document.querySelector('task-workspace'));
}
installTaskimaticAPI();
installTaskGuide();

installTaskAssistant();
