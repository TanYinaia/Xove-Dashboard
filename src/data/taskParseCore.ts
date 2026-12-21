/* ============================================================
   Pure task/project parsing core — no Obsidian imports, kept
   unit-testable with node:test. taskParser.ts wraps these with
   Obsidian's parseYaml.
   ============================================================ */

export type TaskStatus = '待办' | '进行中' | '已阻塞' | '已完成' | '已取消';
export type TaskPriority = '重要且紧急' | '重要不紧急' | '紧急不重要' | '不重要不紧急';
export type TaskType = '普通' | '重复';
/** 任务归属：project = 项目任务（参与阶段/状态体系）；todo = 独立 TODO（只有任务时间，没有状态/开始/截止） */
export type TaskKind = 'project' | 'todo';

export type NodeState = 'todo' | 'done' | 'skip';
export interface DailyNode { s: NodeState; n: string; }

export interface RepeatRule {
	频率?: string;
	每周几?: number[];
	每月几号?: number;
	间隔天数?: number;
}

export interface TaskItem {
	id: string;              // file path relative to vault root
	content: string;         // filename (without .md)
	/** 任务归属：项目任务 or 独立 TODO；所有项目逻辑必须先看这个字段 */
	kind: TaskKind;
	status: TaskStatus;
	priority: TaskPriority | null;
	startDate: string | null;
	dueDate: string | null;
	tags: string[];
	type: TaskType;
	repeatRule: RepeatRule | null;
	reminder: string[];
	notes: string;
	completeTime: string | null;
	dailyNodes: Record<string, DailyNode>;
	projectId: string;       // top-level project folder name
	color: string;           // project color
	sourceFile: string;
	isOverdue: boolean;
	remindDate: string | null; // next remind date YYYY-MM-DD
	parent: string;          // parent task name (父任务)
	archived: boolean;       // 所属项目是否已归档（扫描时由项目 meta 注入）
	/** 独立 TODO 的唯一任务时间（kind === 'todo' 时有效；不写入开始/截止日期） */
	todoDate: string | null;
	/** 独立 TODO 是否已完成（由 完成时间 推导，不使用项目状态字段） */
	todoDone: boolean;
	deps: string[];          // predecessor task names (前置任务) — drives the dependency graph
}

export type ProjectType = 'stage' | 'nostage';

export interface ProjectInfo {
	name: string;           // folder name
	color: string;
	description: string;
	startDate: string | null;
	endDate: string | null;
	createDate: string | null;
	taskCount: number;
	activeCount: number;
	/** 已完成任务数（供「完成数/总数」统计展示；旧数据缺失时可用 taskCount - activeCount 兜底） */
	doneCount?: number;
	path: string;
	stage: number;          // 0-based index into stages (0 = first stage)
	stages?: string[];      // NPDP stage labels from settings
	type: ProjectType;      // 'stage' = 阶段项目, 'nostage' = 非阶段项目
	archived: boolean;      // 是否已归档（frontmatter 归档: true）
}

/** Project type options for the new/edit project modal */
export const PROJECT_TYPE_LIST: { value: ProjectType; label: string }[] = [
	{ value: 'stage', label: '阶段项目' },
	{ value: 'nostage', label: '非阶段项目' },
];

/* ---- Constants ---- */

const DONE_STATUSES: TaskStatus[] = ['已完成', '已取消'];

export const STATUS_LIST: TaskStatus[] = ['待办', '进行中', '已阻塞', '已完成', '已取消'];
export const PRIORITY_LIST: (TaskPriority | '')[] = ['重要且紧急', '重要不紧急', '紧急不重要', '不重要不紧急', ''];
export const TYPE_LIST: TaskType[] = ['普通', '重复'];

export function priorityWeight(p: TaskPriority | null): number {
	switch (p) {
		case '重要且紧急': return 0;
		case '重要不紧急': return 1;
		case '紧急不重要': return 2;
		case '不重要不紧急': return 3;
		default: return 4;
	}
}

/* ---- Helpers ---- */

function getString(fm: Record<string, unknown>, key: string): string | null {
	const v = fm[key];
	if (typeof v === 'string') return v;
	// parseYaml may return numbers (e.g. 阶段: 2) or booleans; coerce so existing
	// callers that expect strings keep working.
	if (typeof v === 'number' || typeof v === 'boolean') return String(v);
	return null;
}

function getStringArray(fm: Record<string, unknown>, key: string): string[] {
	const v = fm[key];
	return Array.isArray(v) ? v.map(String) : [];
}

/** Strip frontmatter, return the markdown body. */
function bodyOf(content: string): string {
	const lines = content.split(/\r?\n/);
	if (lines[0]?.trim() !== '---') return content;
	let i = 1;
	for (; i < lines.length; i++) {
		if (lines[i]?.trim() === '---') { i++; break; }
	}
	return lines.slice(i).join('\n');
}

/**
 * Parse daily nodes from a "## 每日节点" markdown list block in the body.
 * Line format: "- 2026-07-22 ✅ 完成 —— 备注文字"  /  "- 2026-07-23 ⏭️ 未做"  /  "- 2026-07-24 📝 待办"
 */
export function parseDailyNodesFromBody(content: string): Record<string, DailyNode> {
	const out: Record<string, DailyNode> = {};
	const lines = bodyOf(content).split(/\r?\n/);
	let inBlock = false;
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i] ?? '';
		const h = line.match(/^#{1,6}\s+(.+?)\s*$/);
		if (h) { inBlock = (h[1] ?? '').trim() === '每日节点'; continue; }
		if (!inBlock) continue;
		const m = line.match(/^\s*-\s*(\d{4}-\d{2}-\d{2})\b(.*)$/);
		if (!m) continue;
		const date = m[1] ?? '';
		const rest = m[2] ?? '';
		// Three states: skip (未做/跳过), todo (待办/备注 only), done (default).
		const s: NodeState = /未做|跳过|⏭/.test(rest) ? 'skip' : /待办|📝|⏳/.test(rest) ? 'todo' : 'done';
		let n = '';
		const nm = rest.match(/(?:——|—|--)\s*(.+?)\s*$/);
		if (nm) n = (nm[1] ?? '').trim();
		// 续行：缩进的非空行视为同一条目的多行备注（前端 .po-cal__daily-note 用 white-space:pre-wrap 渲染换行）
		while (i + 1 < lines.length) {
			const next = lines[i + 1] ?? '';
			if (/^\s+\S/.test(next)) {
				n += '\n' + next.trim();
				i++;
			} else break;
		}
		out[date] = { s, n };
	}
	return out;
}

/** Serialize daily nodes into a "## 每日节点" markdown list block (sorted by date). */
export function serializeDailyNodesBlock(nodes: Record<string, DailyNode>): string {
	const dates = Object.keys(nodes).sort();
	if (!dates.length) return '';
	const lines = ['## 每日节点'];
	for (const d of dates) {
		const node = nodes[d];
		if (!node) continue;
		const mark = node.s === 'skip' ? '⏭️ 未做' : node.s === 'todo' ? '📝 待办' : '✅ 完成';
		// 多行备注：第一行写在 "- date —" 之后，后续行用 2 空格缩进作为 markdown 列表项续行
		const noteLines = node.n ? node.n.split('\n') : [];
		const first = noteLines.shift() ?? '';
		const note = first ? ` —— ${first}` : '';
		lines.push(`- ${d} ${mark}${note}`);
		for (const cont of noteLines) {
			lines.push(`  ${cont}`);
		}
	}
	return lines.join('\n');
}

/** Legacy: parse daily nodes from a frontmatter object (backward compat). */
function parseDailyNodes(raw: unknown): Record<string, DailyNode> {
	const out: Record<string, DailyNode> = {};
	if (!raw || typeof raw !== 'object') return out;
	for (const [date, val] of Object.entries(raw as Record<string, unknown>)) {
		if (typeof val === 'string') {
			out[date] = val === '~' ? { s: 'skip', n: '' } : { s: 'done', n: val };
		} else if (val && typeof val === 'object') {
			const v = val as Record<string, unknown>;
			const s = v['s'];
			const n = typeof v['n'] === 'string' ? v['n'] : '';
			out[date] = s === 'skip' ? { s: 'skip', n } : { s: 'done', n };
		}
	}
	return out;
}

function localTodayStr(): string {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/* ---- Task parser (frontmatter object -> TaskItem) ---- */

/** Build a TaskItem from already-parsed frontmatter + raw markdown content. */
export function taskFromFm(
	fm: Record<string, unknown>,
	content: string,
	filePath: string,
	projectId: string,
	projectColor?: string,
	today: string = localTodayStr(),
): TaskItem {
	const fileName = filePath.split('/').pop()?.replace(/\.md$/, '') || filePath;

	// TODO 标记：新文件写 `TODO: true`；老文件可能只有 状态/日期，由扫描 TODO 文件夹时
	// 调用 asTodoTask() 统一归一化（见 taskStore.scanTodoTasks）。
	const rawTodo = fm['TODO'];
	const todoMarker = rawTodo === true || rawTodo === 'true' || rawTodo === '是';

	const rawStartDate = getString(fm, '开始日期');
	const rawDueDate = getString(fm, '截止日期');
	const rawStatus = getString(fm, '状态') || '待办';
	// Validate against known statuses; fall back to 待办 on unknown values.
	const parsedStatus: TaskStatus = (STATUS_LIST as string[]).includes(rawStatus) ? (rawStatus as TaskStatus) : '待办';
	const completeTime = getString(fm, '完成时间');

	// TODO 不参与项目状态体系：完成与否由 完成时间 推导，状态仅作为内存派生值。
	const todoDone = todoMarker && (!!completeTime || parsedStatus === '已完成');
	const status: TaskStatus = todoMarker ? (todoDone ? '已完成' : '待办') : parsedStatus;
	const todoDate = todoMarker ? (getString(fm, '任务时间') ?? rawDueDate ?? rawStartDate) : null;
	// TODO 只有单一任务时间，不保留开始/截止日期。
	const startDate = todoMarker ? null : rawStartDate;
	const dueDate = todoMarker ? null : rawDueDate;
	const isOverdue = todoMarker
		? !!todoDate && todoDate < today && !todoDone
		: !!dueDate && dueDate < today && !DONE_STATUSES.includes(status);

	// Priority: validate against known values; null if absent or unrecognized.
	const rawPriority = getString(fm, '优先级');
	const priority: TaskPriority | null = rawPriority && (PRIORITY_LIST as string[]).includes(rawPriority)
		? (rawPriority as TaskPriority)
		: null;

	// Type: validate against known values; fall back to 普通. TODO 不参与重复任务体系。
	const rawType = getString(fm, '类型') || '普通';
	const type: TaskType = todoMarker ? '普通' : (TYPE_LIST as string[]).includes(rawType) ? (rawType as TaskType) : '普通';

	return {
		id: filePath,
		content: fileName,
		kind: todoMarker ? 'todo' : 'project',
		status,
		priority,
		startDate,
		dueDate,
		todoDate,
		todoDone,
		tags: (() => {
			const t = getStringArray(fm, 'tags');
			return t.length ? t : getStringArray(fm, '标签');
		})(),
		type,
		repeatRule: todoMarker ? null : ((fm['重复规则'] as RepeatRule) || null),
		reminder: getStringArray(fm, '提醒'),
		notes: getString(fm, '备注') || '',
		projectId: todoMarker ? '' : projectId,
		color: projectColor || '#3b82f6',
		sourceFile: filePath,
		isOverdue,
		remindDate: todoMarker ? null : getString(fm, '提醒日期'),
		parent: todoMarker ? '' : (getString(fm, '父任务') || ''),
		deps: todoMarker ? [] : getStringArray(fm, '前置任务'),
		completeTime,
		archived: false,
		dailyNodes: (() => {
			// Body block is the source of truth; fall back to legacy frontmatter.
			const body = parseDailyNodesFromBody(content);
			return Object.keys(body).length ? body : parseDailyNodes(fm['每日节点']);
		})(),
	};
}

/** 把任意解析结果归一到独立 TODO 语义：单一任务时间、无状态/开始/截止/重复/父任务。
 *  兼容老 TODO 文件（曾写入 状态 / 开始日期 / 截止日期），只在内存中清洗；写盘时再清理。 */
export function asTodoTask(task: TaskItem, today: string = localTodayStr()): TaskItem {
	const todoDate = task.todoDate ?? task.dueDate ?? task.startDate;
	const done = task.todoDone || !!task.completeTime || task.status === '已完成';
	task.kind = 'todo';
	task.status = done ? '已完成' : '待办';
	task.todoDone = done;
	task.todoDate = todoDate;
	task.startDate = null;
	task.dueDate = null;
	task.type = '普通';
	task.repeatRule = null;
	task.remindDate = null;
	task.projectId = '';
	task.parent = '';
	task.deps = [];
	task.isOverdue = !!todoDate && todoDate < today && !done;
	return task;
}

/* ---- Project parser (frontmatter object -> ProjectInfo) ---- */

/** Build a Partial<ProjectInfo> from already-parsed frontmatter. */
export function projectFromFm(fm: Record<string, unknown>): Partial<ProjectInfo> {
	return {
		name: getString(fm, '项目名称') || undefined,
		color: (getString(fm, '颜色') || '').replace(/^"|"$/g, '') || undefined,
		description: getString(fm, '描述') || undefined,
		startDate: getString(fm, '开始日期') || undefined,
		endDate: getString(fm, '结束日期') || undefined,
		createDate: getString(fm, '创建时间') || undefined,
		stage: parseInt(getString(fm, '阶段') || '0') || 0,
		type: getString(fm, '项目类型') === '非阶段项目' ? 'nostage' : 'stage',
		archived: (() => {
			const v = fm['归档'];
			return v === true || v === 'true' || v === '是' || v === 'yes';
		})(),
	};
}