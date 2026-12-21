/* ============================================================
   Pure task logic (date / recurrence / today-universe rules).
   No Obsidian imports — kept unit-testable with node:test.
   ============================================================ */

import type { TaskItem } from './taskParser';
import { t } from '../i18n/index.ts';

/** YYYY-MM-DD from a Date. */
export function fmtDate(d: Date): string {
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Today as YYYY-MM-DD. */
export function todayStr(today: Date = new Date()): string {
	return fmtDate(today);
}

/** Current datetime as YYYY-MM-DD HH:mm (precise to minute). */
export function nowFmt(today: Date = new Date()): string {
	const p = (n: number) => String(n).padStart(2, '0');
	return `${today.getFullYear()}-${p(today.getMonth() + 1)}-${p(today.getDate())} ${p(today.getHours())}:${p(today.getMinutes())}`;
}

/** Format YYYY-MM-DD → M/D for compact display. */
export function fmtMD(s: string | null): string {
	if (!s) return '';
	const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
	return m ? `${parseInt(m[2] ?? '0', 10)}/${parseInt(m[3] ?? '0', 10)}` : s;
}

/** Compute the next reminder date for a recurring task (null = no rule / expired). */
export function calcNextRemindDate(task: TaskItem, today: Date = new Date()): string | null {
	const rule = task.repeatRule;
	if (!rule) return null;

	const freq = rule['频率'] || '';
	const next = new Date(today);

	if (freq === '每天') {
		const interval = rule['间隔天数'];
		next.setDate(next.getDate() + (interval && interval >= 1 ? interval : 1));
	} else if (freq === '工作日') {
		do { next.setDate(next.getDate() + 1); } while (next.getDay() === 0 || next.getDay() === 6);
	} else if (freq === '每周') {
		const days = rule['每周几'];
		if (days && days.length) {
			const todayDow = today.getDay() === 0 ? 7 : today.getDay();
			const sorted = [...days].sort((a, b) => a - b);
			const nextDay = sorted.find((d) => d > todayDow);
			if (nextDay) {
				next.setDate(next.getDate() + (nextDay - todayDow));
			} else {
				next.setDate(next.getDate() + (7 - todayDow + (sorted[0] ?? 1)));
			}
		} else {
			next.setDate(next.getDate() + 7);
		}
	} else if (freq === '每月') {
		const dayOfMonth = rule['每月几号'];
		if (dayOfMonth) {
			next.setMonth(next.getMonth() + 1);
			next.setDate(Math.min(dayOfMonth, new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate()));
		} else {
			next.setMonth(next.getMonth() + 1);
		}
	} else if (freq === '自定义') {
		const interval = rule['间隔天数'];
		next.setDate(next.getDate() + (interval || 1));
	} else {
		return null;
	}

	// Bounds: if the next occurrence falls after the end date, the recurrence has
	// expired — stop advancing so the task can be closed.
	const nextStr = fmtDate(next);
	if (task.dueDate && nextStr > task.dueDate) return null;
	return nextStr;
}

/** Universe of tasks relevant to "today" (TODO list + progress rings).
 *  INCLUDES tasks completed earlier today (stable denominator for the ring);
 *  excludes cancelled tasks and prior-day completions.
 *  keepDone=true 时保留「今天完成的」任务（含今天打卡的每日节点），供「完成后不消失」开关使用；
 *  更早日期完成的已完成任务不混入今天的列表（避免历史完成项反复出现在 TODO 里）。 */
export function getTodayUniverse(tasks: TaskItem[], today: string = todayStr(), keepDone: boolean = false): TaskItem[] {
	return tasks.filter((t) => {
		// 独立 TODO：只有「任务时间」，没有开始/截止/重复语义
		if (t.kind === 'todo') {
			if (t.completeTime && t.completeTime.startsWith(today)) return true;
			if (t.status === '已完成') return false;
			if (!t.todoDate) return true;
			return t.todoDate <= today;
		}
		if (t.status === '已取消') return false;
		if (t.completeTime && t.completeTime.startsWith(today)) return true; // 今天完成的（含 keepDone 开启时展示）
		if (t.status === '已完成') return false; // 更早完成的已完成任务不属于今天
		// Recurring: show if next 提醒日期 is today or already past (a missed
		// occurrence stays pending and reachable, instead of vanishing).
		if (t.type === '重复') {
			if (t.remindDate) return t.remindDate <= today;
			return !t.startDate || t.startDate <= today;
		}
		if (t.remindDate === today) return true;
		if (t.dueDate === today) return true;
		if (t.startDate === today) return true;
		if (t.startDate && t.dueDate && t.startDate <= today && t.dueDate >= today) return true;
		if (t.dueDate && t.dueDate < today) return true; // overdue counts as today's
		if (!t.remindDate && t.startDate && t.startDate <= today) return true;
		return false;
	});
}

/** Today's *pending* tasks — what the TODO list actually shows.
 *  Hides already-completed tasks and today's checked-in daily nodes.
 *  keepDone=true 时保留已完成任务（含今日打卡的每日节点），由 UI 以变灰删除线展示。 */
export function getTodayTasks(tasks: TaskItem[], today: string = todayStr(), keepDone: boolean = false): TaskItem[] {
	return getTodayUniverse(tasks, today, keepDone).filter((t) => {
		const node = t.dailyNodes && t.dailyNodes[today];
		if (node && node.s === 'skip') return false; // 「今日不做」永远排除（不算完成也不算待办）
		if (keepDone) {
			// 保留已完成：仅限「今天完成的」任务（今日打卡 done 同样算今天活动），历史完成的不混入。
			// 重复任务完成 = 推进 next 提醒，同样归为今天完成 → 保留并由画布变灰呈现。
			if (t.status === '已完成') return !!(t.completeTime && t.completeTime.startsWith(today));
			if (t.completeTime && t.completeTime.startsWith(today)) return true;
			if (node && node.s === 'done') return true;
		}
		if (t.status === '已完成') return false;
		if (t.completeTime && t.completeTime.startsWith(today)) return false; // recurring occurrence done today
		// Multi-day task: hide today if today's node already done/skipped
		if (node && (node.s === 'done' || node.s === 'skip')) return false;
		return true;
	});
}

/** Whether a 待办 task should auto-advance to 进行中 because its task date has arrived.
 *  今日节点已标记「完成」或「不做」的任务不受影响。 */
export function shouldAutoStartTask(t: TaskItem, today: string = todayStr()): boolean {
	// TODO 不参与项目状态体系，永远不会自动变成「进行中」
	if (t.kind === 'todo') return false;
	if (t.status !== '待办') return false;
	// 今日已完成（重复任务完成后仍保留待办状态）不再自动开始
	if (t.completeTime && t.completeTime.startsWith(today)) return false;
	const node = t.dailyNodes && t.dailyNodes[today];
	if (node && (node.s === 'done' || node.s === 'skip')) return false;
	const taskDate = t.startDate ?? t.remindDate ?? t.dueDate;
	return !!taskDate && taskDate <= today;
}

/** "Done today" = whole task 已完成, OR today's daily node is done,
 *  OR a recurring task already advanced today (完成时间 == today). */
export function isDoneToday(t: TaskItem, today: string = todayStr()): boolean {
	if (t.status === '已完成') return true;
	if (t.completeTime && t.completeTime.startsWith(today)) return true;
	const node = t.dailyNodes && t.dailyNodes[today];
	return !!node && node.s === 'done';
}

/** "Skip today" = today's daily node marked skip — resolved for today,
 *  so it leaves the denominator (not an open task, not a completion). */
export function isSkipToday(t: TaskItem, today: string = todayStr()): boolean {
	const node = t.dailyNodes && t.dailyNodes[today];
	return !!node && node.s === 'skip';
}

/** Days between dueDate and today (>= 0). */
export function overdueDays(dueDate: string | null, today: Date = new Date()): number {
	if (!dueDate) return 0;
	const d = new Date(dueDate + 'T00:00:00');
	const t = new Date(today); t.setHours(0, 0, 0, 0);
	return Math.max(0, Math.round((t.getTime() - d.getTime()) / 86400000));
}

/** Urgency label + color key derived from task priority (紧急程度).
 *  label 跟随当前语言，key 用于 CSS data-urg 钩子（与颜色对应），不受语言影响。 */
export function urgencyMeta(priority: TaskItem['priority']): { label: string; key: string } | null {
	switch (priority) {
		case '重要且紧急': return { label: t('modal.urgHigh'), key: 'high' };
		case '紧急不重要': return { label: t('modal.urgMid'), key: 'mid' };
		case '重要不紧急': return { label: t('modal.urgLow'), key: 'low' };
		case '不重要不紧急': return { label: t('modal.urgNone'), key: 'none' };
		default: return null;
	}
}

/** 按父子关系重排后的任务条目（供 TODO 卡片缩进展示） */
export interface ParentOrderedTask {
	task: TaskItem;
	/** 层级：0 = 顶层任务，子任务依次 +1 */
	depth: number;
	/** 直接子任务数量（父任务行用于提示） */
	childCount: number;
	/** 父任务名称；顶层任务为空字符串 */
	parentName: string;
}

/**
 * 按「父任务」字段把任务排成父子层级：
 * - 顶层任务保持传入顺序（调用方先按完成/逾期/优先级排好）；
 * - 子任务紧跟其父任务之后，深度优先；同级保持传入顺序；
 * - 父任务不在当前列表中的子任务按顶层任务展示；
 * - 同名任务优先匹配同一项目内的父任务；循环引用只输出一次，不会死循环。
 */
export function orderTasksWithParent(tasks: TaskItem[]): ParentOrderedTask[] {
	const byName = new Map<string, TaskItem[]>();
	for (const task of tasks) {
		const arr = byName.get(task.content) ?? [];
		arr.push(task);
		byName.set(task.content, arr);
	}

	const parentOf = (child: TaskItem): TaskItem | null => {
		if (!child.parent) return null;
		const candidates = byName.get(child.parent);
		if (!candidates || candidates.length === 0) return null;
		const parent = candidates.find((c) => c.projectId === child.projectId) ?? candidates[0] ?? null;
		return parent === child ? null : parent;
	};

	const childrenOf = new Map<TaskItem, TaskItem[]>();
	const roots: TaskItem[] = [];
	for (const task of tasks) {
		const parent = parentOf(task);
		if (!parent) { roots.push(task); continue; }
		const kids = childrenOf.get(parent) ?? [];
		kids.push(task);
		childrenOf.set(parent, kids);
	}

	const out: ParentOrderedTask[] = [];
	const emitted = new Set<TaskItem>();
	const emit = (task: TaskItem, depth: number, parentName: string): void => {
		if (emitted.has(task)) return;
		emitted.add(task);
		const kids = (childrenOf.get(task) ?? []).filter((k) => !emitted.has(k));
		out.push({ task, depth, childCount: kids.length, parentName });
		for (const kid of kids) emit(kid, depth + 1, task.content);
	};

	for (const root of roots) emit(root, 0, '');
	// 循环引用中的任务没有可达的顶层根：按原顺序补在末尾，保证一条都不丢
	for (const task of tasks) if (!emitted.has(task)) emit(task, 0, '');
	return out;
}