import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { buildTodaySchedule } from '../js/today-time-model.js';
import { normalizeTask, durationForTask, TIMER_ACTORS } from '../js/task-model.js';

const source = fs.readFileSync(new URL('../webcomp/task-workspace.js', import.meta.url), 'utf8');
const Workspace = vm.runInNewContext(source.slice(source.indexOf('class TaskWorkspace'), source.indexOf('export {')) + '\nTaskWorkspace', {
    HTMLElement: class {}, TIMER_ACTORS, durationForTask
});
const now = new Date(2026, 10, 14, 9).getTime();

test('Times sorting changes scheduled task positions instead of being overwritten by priority', () => {
    const workspace = Object.create(Workspace.prototype);
    workspace.tasks = [
        normalizeTask({id: 'z', text: 'Zebra', priority: 1, today: true, estimatedMinutes: 30}),
        normalizeTask({id: 'a', text: 'Alpha', priority: 2, today: true, estimatedMinutes: 10}),
        normalizeTask({id: 'other', text: 'Not today', today: false})
    ];
    const controls = {sortKey: 'name', sortDir: 'asc'};
    const timeline = {set tasks(tasks) {
        this.schedule = buildTodaySchedule(tasks, now, 5, {preserveOrder: this.preserveOrder});
    }};
    workspace.querySelector = selector => selector === '.today-sort' ? controls : timeline;
    workspace.renderTodaySchedule();
    assert.deepEqual(Array.from(timeline.schedule.tasks, task => task.id), ['a', 'z']);
    assert.equal(timeline.schedule.segments[1].start, now + 10 * 60000);
    controls.sortDir = 'desc';
    workspace.renderTodaySchedule();
    assert.deepEqual(Array.from(timeline.schedule.tasks, task => task.id), ['z', 'a']);
    assert.equal(timeline.schedule.segments[1].start, now + 30 * 60000);
    controls.sortKey = 'priority';
    workspace.renderTodaySchedule();
    assert.deepEqual(Array.from(timeline.schedule.tasks, task => task.id), ['a', 'z']);
    workspace.tasks[0].priority = 3;
    workspace.renderTodaySchedule();
    assert.deepEqual(Array.from(timeline.schedule.tasks, task => task.id), ['z', 'a']);
});

test('calendar task modal uses the current record, stays editable after updates and closes on deletion', () => {
    const workspace = Object.create(Workspace.prototype);
    workspace.tasks = [{id: 'a', text: 'Current title'}];
    workspace.agents = [];
    workspace.plans = [];
    workspace.associationCatalogFor = () => ({});
    workspace.priorityLimitFor = () => 1;
    let item;
    const editor = {replaceChildren(next) { item = next; }};
    const dialog = {
        open: false,
        querySelector: selector => selector === '.calendar-task-editor' ? editor : item,
        showModal() { this.open = true; },
        close() { this.open = false; }
    };
    workspace.querySelector = () => dialog;
    workspace.createTaskItem = task => ({task,
        setExpanded(value) { this.expanded = value; },
        shadowRoot: {querySelector: () => ({focus() {}})}
    });
    workspace.openCalendarTask('a');
    assert.equal(dialog.open, true);
    assert.equal(item.task.text, 'Current title');
    assert.equal(item.expanded, true);
    assert.equal(item.calendarMode, true);
    workspace.tasks[0] = {id: 'a', text: 'Saved edit'};
    workspace.syncCalendarTaskDialog();
    assert.equal(item.task.text, 'Saved edit');
    workspace.tasks = [];
    workspace.syncCalendarTaskDialog();
    assert.equal(dialog.open, false);
});
