import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { TaskItem } from './taskParser.ts';
import {
	fmtDate, todayStr, nowFmt, fmtMD,
	calcNextRemindDate, getTodayUniverse, getTodayTasks,
	isDoneToday, isSkipToday, overdueDays, urgencyMeta, orderTasksWithParent,
	shouldAutoStartTask,
} from './taskLogic.ts';

function makeTask(partial: Partial<TaskItem> = {}): TaskItem {
	return {
		id: 'p/t.md', content: 't', kind: 'project', status: '待办', priority: null,
		startDate: null, dueDate: null, todoDate: null, todoDone: false, tags: [], type: '普通',
		repeatRule: null, reminder: [], notes: '', completeTime: null,
		dailyNodes: {}, projectId: 'p', color: '#fff', sourceFile: 'p/t.md',
		isOverdue: false, remindDate: null, parent: '', deps: [], archived: false,
		...partial,
	};
}

/* ---- fmtDate / todayStr / nowFmt / fmtMD ---- */

test('fmtDate pads month/day', () => {
	assert.equal(fmtDate(new Date(2026, 0, 5)), '2026-01-05');
	assert.equal(fmtDate(new Date(2026, 11, 31)), '2026-12-31');
});

test('todayStr defaults to today and accepts a Date', () => {
	assert.equal(todayStr(new Date(2026, 7, 8)), '2026-08-08');
	assert.equal(todayStr(), fmtDate(new Date()));
});

test('nowFmt includes HH:mm', () => {
	assert.equal(nowFmt(new Date(2026, 7, 8, 9, 5)), '2026-08-08 09:05');
});

test('fmtMD formats YYYY-MM-DD to M/D', () => {
	assert.equal(fmtMD('2026-08-08'), '8/8');
	assert.equal(fmtMD(null), '');
	assert.equal(fmtMD('not-a-date'), 'not-a-date');
});

/* ---- shouldAutoStartTask ---- */

test('待办任务到达开始日期后自动开始', () => {
	const t = makeTask({ startDate: '2026-08-08' });
	assert.equal(shouldAutoStartTask(t, '2026-08-08'), true);
	assert.equal(shouldAutoStartTask(t, '2026-08-09'), true);
	assert.equal(shouldAutoStartTask(t, '2026-08-07'), false);
});

test('非待办任务不自动开始', () => {
	assert.equal(shouldAutoStartTask(makeTask({ status: '进行中', startDate: '2026-08-01' }), '2026-08-08'), false);
	assert.equal(shouldAutoStartTask(makeTask({ status: '已完成', startDate: '2026-08-01' }), '2026-08-08'), false);
});

test('今日已完成 / 不做的时间节点不受自动开始影响', () => {
	const done = makeTask({ startDate: '2026-08-01', dailyNodes: { '2026-08-08': { s: 'done', n: '' } } });
	const skip = makeTask({ startDate: '2026-08-01', dailyNodes: { '2026-08-08': { s: 'skip', n: '' } } });
	const doneToday = makeTask({ startDate: '2026-08-01', completeTime: '2026-08-08 09:30' });
	assert.equal(shouldAutoStartTask(done, '2026-08-08'), false);
	assert.equal(shouldAutoStartTask(skip, '2026-08-08'), false);
	assert.equal(shouldAutoStartTask(doneToday, '2026-08-08'), false);
});

test('无任务日期不自动开始', () => {
	assert.equal(shouldAutoStartTask(makeTask(), '2026-08-08'), false);
});

/* ---- calcNextRemindDate ---- */

test('daily recurrence defaults to +1 day', () => {
	const t = makeTask({ type: '重复', repeatRule: { 频率: '每天' } });
	assert.equal(calcNextRemindDate(t, new Date(2026, 7, 8)), '2026-08-09');
});

test('daily recurrence respects interval days', () => {
	const t = makeTask({ type: '重复', repeatRule: { 频率: '每天', 间隔天数: 3 } });
	assert.equal(calcNextRemindDate(t, new Date(2026, 7, 8)), '2026-08-11');
});

test('workday recurrence skips weekends (Sat -> Mon)', () => {
	const t = makeTask({ type: '重复', repeatRule: { 频率: '工作日' } });
	assert.equal(calcNextRemindDate(t, new Date(2026, 7, 8)), '2026-08-10'); // Sat
	assert.equal(calcNextRemindDate(t, new Date(2026, 7, 7)), '2026-08-10'); // Fri
});

test('weekly recurrence picks the next selected weekday', () => {
	const t = makeTask({ type: '重复', repeatRule: { 频率: '每周', 每周几: [3, 5] } });
	assert.equal(calcNextRemindDate(t, new Date(2026, 7, 5)), '2026-08-07'); // Wed -> Fri
	const t2 = makeTask({ type: '重复', repeatRule: { 频率: '每周', 每周几: [1] } });
	assert.equal(calcNextRemindDate(t2, new Date(2026, 7, 6)), '2026-08-10'); // Thu -> next Mon
});

test('weekly recurrence without days defaults to +7', () => {
	const t = makeTask({ type: '重复', repeatRule: { 频率: '每周' } });
	assert.equal(calcNextRemindDate(t, new Date(2026, 7, 8)), '2026-08-15');
});

test('monthly recurrence on a fixed day', () => {
	const t = makeTask({ type: '重复', repeatRule: { 频率: '每月', 每月几号: 15 } });
	assert.equal(calcNextRemindDate(t, new Date(2026, 7, 8)), '2026-09-15');
});

test('monthly day 31 clamps to the last day of the month', () => {
	const t = makeTask({ type: '重复', repeatRule: { 频率: '每月', 每月几号: 31 } });
	assert.equal(calcNextRemindDate(t, new Date(2026, 7, 8)), '2026-09-30');
});

test('monthly recurrence without a day keeps the same day next month', () => {
	const t = makeTask({ type: '重复', repeatRule: { 频率: '每月' } });
	assert.equal(calcNextRemindDate(t, new Date(2026, 7, 8)), '2026-09-08');
});

test('custom recurrence uses interval days', () => {
	const t = makeTask({ type: '重复', repeatRule: { 频率: '自定义', 间隔天数: 5 } });
	assert.equal(calcNextRemindDate(t, new Date(2026, 7, 8)), '2026-08-13');
});

test('recurrence returns null without a rule or for unknown frequency', () => {
	assert.equal(calcNextRemindDate(makeTask(), new Date(2026, 7, 8)), null);
	const t = makeTask({ type: '重复', repeatRule: { 频率: '每季度' } });
	assert.equal(calcNextRemindDate(t, new Date(2026, 7, 8)), null);
});

test('recurrence stops advancing once past the end date', () => {
	const t = makeTask({ type: '重复', repeatRule: { 频率: '每天' }, dueDate: '2026-08-09' });
	assert.equal(calcNextRemindDate(t, new Date(2026, 7, 8)), '2026-08-09');
	const expired = makeTask({ type: '重复', repeatRule: { 频率: '每天' }, dueDate: '2026-08-08' });
	assert.equal(calcNextRemindDate(expired, new Date(2026, 7, 8)), null);
});

/* ---- getTodayUniverse ---- */

test('universe excludes cancelled and non-today completed tasks', () => {
	const tasks = [
		makeTask({ status: '已取消' }),
		makeTask({ status: '已完成', completeTime: '2026-08-01 10:00' }),
		makeTask({ status: '已完成', completeTime: '2026-08-08 09:00' }),
	];
	const ids = getTodayUniverse(tasks, '2026-08-08').map((t) => t.id);
	assert.deepEqual(ids, ['p/t.md']);
});

test('universe includes recurring tasks whose remind date is today or past', () => {
	const tasks = [
		makeTask({ type: '重复', remindDate: '2026-08-08' }),
		makeTask({ type: '重复', remindDate: '2026-08-07' }),
		makeTask({ type: '重复', remindDate: '2026-08-09' }),
	];
	assert.equal(getTodayUniverse(tasks, '2026-08-08').length, 2);
});

test('universe includes recurring tasks without a remind date when started', () => {
	const tasks = [
		makeTask({ type: '重复', startDate: '2026-08-01' }),
		makeTask({ type: '重复', startDate: '2026-08-09' }),
		makeTask({ type: '重复', startDate: null }),
	];
	assert.equal(getTodayUniverse(tasks, '2026-08-08').length, 2);
});

test('universe includes ordinary tasks matching today or overdue', () => {
	const tasks = [
		makeTask({ remindDate: '2026-08-08' }),
		makeTask({ dueDate: '2026-08-08' }),
		makeTask({ startDate: '2026-08-08' }),
		makeTask({ startDate: '2026-08-01', dueDate: '2026-08-10' }),
		makeTask({ dueDate: '2026-08-05' }), // overdue
		makeTask({ remindDate: '2026-08-09' }), // future -> excluded
		makeTask({ startDate: '2026-08-09' }), // future -> excluded
	];
	assert.equal(getTodayUniverse(tasks, '2026-08-08').length, 5);
});

/* ---- getTodayTasks ---- */

test('today tasks hide completed, done/skipped daily nodes', () => {
	const tasks = [
		makeTask({ status: '已完成', dueDate: '2026-08-08' }),
		makeTask({ type: '重复', completeTime: '2026-08-08 08:00' }),
		makeTask({ dailyNodes: { '2026-08-08': { s: 'done', n: '' } }, dueDate: '2026-08-08' }),
		makeTask({ dailyNodes: { '2026-08-08': { s: 'skip', n: '' } }, dueDate: '2026-08-08' }),
		makeTask({ dailyNodes: { '2026-08-08': { s: 'todo', n: '' } }, dueDate: '2026-08-08' }),
		makeTask({ dueDate: '2026-08-08' }),
	];
	assert.equal(getTodayTasks(tasks, '2026-08-08').length, 2);
});

test('keepDone keeps ordinary done tasks AND a just-advanced recurring task', () => {
	const today = '2026-08-08';
	const tasks = [
		// 普通任务今天完成 → 保留（变灰）
		makeTask({ status: '已完成', completeTime: '2026-08-08 09:00', dueDate: '2026-08-08' }),
		// 重复任务完成 = 推进 remindDate 到未来 + completeTime 置为今天 → 保留（变灰）
		makeTask({ type: '重复', completeTime: '2026-08-08 09:00', remindDate: '2026-08-09' }),
		// 逾期完成的普通任务 → 保留
		makeTask({ status: '已完成', completeTime: '2026-08-08 09:00', dueDate: '2026-08-06' }),
		// 未完成普通任务 → 保留
		makeTask({ dueDate: '2026-08-08' }),
	];
	const result = getTodayTasks(tasks, today, true);
	assert.equal(result.length, 4, 'all four should stay when keepDone is on');
	assert.ok(result.some((t) => t.type === '重复'), 'advanced recurring task must stay (greyed)');
});

/* ---- isDoneToday / isSkipToday ---- */

test('isDoneToday checks status, completeTime and daily node', () => {
	assert.equal(isDoneToday(makeTask({ status: '已完成', dueDate: '2026-08-08' }), '2026-08-08'), true);
	assert.equal(isDoneToday(makeTask({ completeTime: '2026-08-08 08:00' }), '2026-08-08'), true);
	assert.equal(isDoneToday(makeTask({ dailyNodes: { '2026-08-08': { s: 'done', n: '' } }, dueDate: '2026-08-08' }), '2026-08-08'), true);
	assert.equal(isDoneToday(makeTask(), '2026-08-08'), false);
});

test('isSkipToday checks only the daily node', () => {
	assert.equal(isSkipToday(makeTask({ dailyNodes: { '2026-08-08': { s: 'skip', n: '' } }, dueDate: '2026-08-08' }), '2026-08-08'), true);
	assert.equal(isSkipToday(makeTask({ dailyNodes: { '2026-08-08': { s: 'done', n: '' } }, dueDate: '2026-08-08' }), '2026-08-08'), false);
	assert.equal(isSkipToday(makeTask(), '2026-08-08'), false);
});

/* ---- overdueDays ---- */

test('overdueDays computes positive days and clamps to zero', () => {
	assert.equal(overdueDays(null, new Date(2026, 7, 8)), 0);
	assert.equal(overdueDays('2026-08-08', new Date(2026, 7, 8)), 0);
	assert.equal(overdueDays('2026-08-06', new Date(2026, 7, 8)), 2);
	assert.equal(overdueDays('2026-08-09', new Date(2026, 7, 8)), 0);
});

/* ---- urgencyMeta ---- */

test('urgencyMeta maps every priority', () => {
	assert.deepEqual(urgencyMeta('重要且紧急'), { label: '紧急', key: 'high' });
	assert.deepEqual(urgencyMeta('紧急不重要'), { label: '较急', key: 'mid' });
	assert.deepEqual(urgencyMeta('重要不紧急'), { label: '一般', key: 'low' });
	assert.deepEqual(urgencyMeta('不重要不紧急'), { label: '不急', key: 'none' });
	assert.equal(urgencyMeta(null), null);
});

/* ---- orderTasksWithParent ---- */

test('orderTasksWithParent places children right below their parent', () => {
	const a = makeTask({ content: 'A', id: 'p/A.md' });
	const b = makeTask({ content: 'B', id: 'p/B.md' });
	const child = makeTask({ content: 'A-1', id: 'p/A-1.md', parent: 'A' });
	const out = orderTasksWithParent([a, b, child]);
	assert.deepEqual(out.map((o) => [o.task.content, o.depth, o.parentName]), [
		['A', 0, ''],
		['A-1', 1, 'A'],
		['B', 0, ''],
	]);
	assert.equal(out[0]?.childCount, 1);
});

test('orderTasksWithParent nests grandchildren and keeps sibling order', () => {
	const a = makeTask({ content: 'A', id: 'p/A.md' });
	const c1 = makeTask({ content: 'A-1', id: 'p/A-1.md', parent: 'A' });
	const c2 = makeTask({ content: 'A-2', id: 'p/A-2.md', parent: 'A' });
	const g = makeTask({ content: 'A-1-x', id: 'p/A-1-x.md', parent: 'A-1' });
	const out = orderTasksWithParent([a, c1, c2, g]);
	assert.deepEqual(out.map((o) => [o.task.content, o.depth]), [
		['A', 0], ['A-1', 1], ['A-1-x', 2], ['A-2', 1],
	]);
});

test('orderTasksWithParent treats missing parents as top level', () => {
	const orphan = makeTask({ content: 'C', id: 'p/C.md', parent: 'missing' });
	const other = makeTask({ content: 'D', id: 'p/D.md' });
	const out = orderTasksWithParent([orphan, other]);
	assert.deepEqual(out.map((o) => [o.task.content, o.depth]), [['C', 0], ['D', 0]]);
});

test('orderTasksWithParent is cycle-safe and emits every task once', () => {
	const a = makeTask({ content: 'A', id: 'p/A.md', parent: 'B' });
	const b = makeTask({ content: 'B', id: 'p/B.md', parent: 'A' });
	const out = orderTasksWithParent([a, b]);
	assert.equal(out.length, 2);
	assert.deepEqual(new Set(out.map((o) => o.task.content)), new Set(['A', 'B']));
});

test('orderTasksWithParent prefers a same-project parent when names collide', () => {
	const p1 = makeTask({ content: 'X', id: 'p1/X.md', projectId: 'p1' });
	const p2 = makeTask({ content: 'X', id: 'p2/X.md', projectId: 'p2' });
	const child = makeTask({ content: 'X-child', id: 'p2/X-child.md', parent: 'X', projectId: 'p2' });
	const out = orderTasksWithParent([p1, p2, child]);
	const childEntry = out.find((o) => o.task === child);
	assert.equal(childEntry?.depth, 1);
	// 归属 p2 的 X（而不是先出现的 p1/X）
	const p2Entry = out.find((o) => o.task === p2);
	assert.equal(p2Entry?.childCount, 1);
});

/* ---- 独立 TODO ---- */

test('TODO 用任务时间判断今日，逾期仍可见，且不会自动开始', () => {
	const todo = makeTask({ kind: 'todo', todoDate: '2026-01-02' });
	assert.equal(getTodayTasks([todo], '2026-01-01').length, 0);
	assert.equal(getTodayTasks([todo], '2026-01-02').length, 1);
	assert.equal(getTodayTasks([todo], '2026-01-03').length, 1);
	assert.equal(shouldAutoStartTask(todo, '2026-01-03'), false);
});

test('已完成 TODO 默认隐藏，keepDone 时保留', () => {
	const done = makeTask({
		kind: 'todo', status: '已完成', todoDone: true,
		todoDate: '2026-01-02', completeTime: '2026-01-02 10:00',
	});
	assert.equal(getTodayTasks([done], '2026-01-02').length, 0);
	assert.equal(getTodayTasks([done], '2026-01-02', true).length, 1);
});