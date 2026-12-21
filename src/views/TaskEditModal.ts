import { App, Modal, Notice, TFile } from 'obsidian';
import { TaskItem, TaskStatus, TaskPriority, STATUS_LIST, PRIORITY_LIST, NodeState, DailyNode, serializeDailyNodesBlock, ProjectInfo } from '../data/taskParser';
import { writeFrontmatter as fmWriteFrontmatter, yamlScalar } from '../data/frontmatterWriter';
import { UI_TEXT, MODAL_TEXT } from '../constants';
import { t } from '../i18n';

interface TaskEditModalOptions {
	app: App;
	task: TaskItem;
	onSave: () => void;
	presetTodayNode?: NodeState;
	projects: ProjectInfo[];
	allTasks: TaskItem[];
	projectsFolder: string;
	/** 任务详情显示模式：detail（详细，显示全部字段）/ compact（简洁，隐藏项目/类型/父任务） */
	taskDetailMode?: 'detail' | 'compact';
}

export class TaskEditModal extends Modal {
	private opts: TaskEditModalOptions;
	private presetTodayNode?: NodeState;
	private activeState?: NodeState;
	/** 每日节点轴当前查看的日期（默认今日）；点击其它节点时切换，仅今日可编辑 */
	private viewDate = '';

	constructor(opts: TaskEditModalOptions) {
		super(opts.app);
		this.opts = opts;
		this.presetTodayNode = opts.presetTodayNode;
	}

	onOpen(): void {
		const { contentEl } = this;
		const task = this.opts.task;
		const isTodo = task.kind === 'todo';
		contentEl.addClass('ad-task-modal');
		this.containerEl.closest('.modal-container')?.addClass('dashboard-modal');
		contentEl.createEl('h3', { cls: 'ad-modal-title', text: isTodo ? t('modal.todoDetailTitle') : UI_TEXT.taskDetail });
		if (isTodo) contentEl.createDiv({ cls: 'ad-modal-hint', text: t('modal.todoHint') });

		// ---- Title (editable name) ----
		this.field(MODAL_TEXT.taskName, (wrap) => {
			wrap.createEl('input', { cls: 'ad-modal-input ad-edit-title', attr: { type: 'text', value: task.content } });
		});

		// ---- 归属 / 状态：只有项目任务才有；TODO 不存在项目、类型、父任务、状态 ----
		let projSel: HTMLSelectElement | undefined;
		let typeSel: HTMLSelectElement | undefined;
		let parentSel: HTMLSelectElement | undefined;
		let statusSel: HTMLSelectElement | undefined;
		if (!isTodo) {
			const row0 = contentEl.createDiv({ cls: 'ad-modal-row' });
			const projCol = row0.createDiv({ cls: 'ad-modal-col' });
			this.label(projCol, MODAL_TEXT.project);
			const projSelect = projCol.createEl('select', { cls: 'ad-modal-input' });
			for (const p of this.opts.projects) {
				projSelect.createEl('option', { text: p.name, attr: { value: p.name } });
			}
			if (task.projectId) projSelect.value = task.projectId;

			const typeCol = row0.createDiv({ cls: 'ad-modal-col' });
			this.label(typeCol, MODAL_TEXT.type);
			const typeSelect = typeCol.createEl('select', { cls: 'ad-modal-input' });
			typeSelect.createEl('option', { text: MODAL_TEXT.typeNormal, attr: { value: '普通' } });
			typeSelect.createEl('option', { text: MODAL_TEXT.typeRecurring, attr: { value: '重复' } });
			typeSelect.value = task.type === '重复' ? '重复' : '普通';

			const parentLabel = this.label(contentEl, MODAL_TEXT.parent);
			const parentSelect = contentEl.createEl('select', { cls: 'ad-modal-input' });
			parentSelect.createEl('option', { text: MODAL_TEXT.noParent, attr: { value: '' } });
			const populateParents = (projectName: string): void => {
				// 父任务只能是同一项目下的其他任务（排除自身；TODO 不属于任何项目，不参与父任务）
				const filtered = (this.opts.allTasks || []).filter((t) => t.kind !== 'todo' && t.projectId === projectName && t.id !== task.id);
				while (parentSelect.options.length > 1) parentSelect.remove(1);
				for (const t of filtered) {
					parentSelect.createEl('option', { text: t.content, attr: { value: t.content } });
				}
			};
			populateParents(projSelect.value);
			if (task.parent) parentSelect.value = task.parent;
			projSelect.addEventListener('change', () => { populateParents(projSelect.value); });

			// （前置任务字段已移除：与「父任务」功能重复，避免两种层级关系混淆；
			//   已有的 前置任务 数据保留不动，依赖图视图仍照常读取。）

			// ---- 简洁模式：隐藏所属项目 / 任务类型 / 父任务（仍保留编辑能力，仅不展示） ----
			if (this.opts.taskDetailMode === 'compact') {
				row0.hide();
				parentLabel.hide();
				parentSelect.hide();
			}

			// ---- Status ----
			contentEl.createEl('label', { cls: 'ad-modal-label', text: MODAL_TEXT.editStatus });
			const statusSelect = contentEl.createEl('select', { cls: 'ad-modal-input' });
			for (const s of STATUS_LIST) {
				const opt = statusSelect.createEl('option', { text: UI_TEXT.statusLabel(s), attr: { value: s } });
				if (s === task.status) opt.selected = true;
			}

			projSel = projSelect;
			typeSel = typeSelect;
			parentSel = parentSelect;
			statusSel = statusSelect;
		}

		// ---- Priority ----
		contentEl.createEl('label', { cls: 'ad-modal-label', text: MODAL_TEXT.editPriority });
		const prioSel = contentEl.createEl('select', { cls: 'ad-modal-input' });
		prioSel.createEl('option', { text: UI_TEXT.notSet, attr: { value: '' } });
		for (const p of PRIORITY_LIST) {
			if (!p) continue;
			const opt = prioSel.createEl('option', { text: UI_TEXT.prioText(p), attr: { value: p } });
			if (p === task.priority) opt.selected = true;
		}

		// ---- Dates ----
		let startInput: HTMLInputElement | undefined;
		let endInput: HTMLInputElement | undefined;
		let todoDateInput: HTMLInputElement | undefined;
		if (isTodo) {
			// TODO 只有一条「任务时间」，没有开始/截止日期
			const todoRow = contentEl.createDiv({ cls: 'ad-modal-row' });
			const todoCol = todoRow.createDiv({ cls: 'ad-modal-col' });
			todoCol.createEl('label', { cls: 'ad-modal-label', text: t('modal.todoTime') });
			todoDateInput = todoCol.createEl('input', { cls: 'ad-modal-input ad-todo-time', attr: { type: 'date' } });
			if (task.todoDate) todoDateInput.value = task.todoDate;
		} else {
			const row = contentEl.createDiv({ cls: 'ad-modal-row' });
			const startCol = row.createDiv({ cls: 'ad-modal-col' });
			startCol.createEl('label', { cls: 'ad-modal-label', text: MODAL_TEXT.editStart });
			startInput = startCol.createEl('input', { cls: 'ad-modal-input', attr: { type: 'date' } });
			if (task.startDate) startInput.value = task.startDate;

			const endCol = row.createDiv({ cls: 'ad-modal-col' });
			endCol.createEl('label', { cls: 'ad-modal-label', text: MODAL_TEXT.editDue });
			endInput = endCol.createEl('input', { cls: 'ad-modal-input', attr: { type: 'date' } });
			if (task.dueDate) endInput.value = task.dueDate;
		}

		// ---- Notes ----
		contentEl.createEl('label', { cls: 'ad-modal-label', text: MODAL_TEXT.editNotes });
		const notesArea = contentEl.createEl('textarea', { cls: 'ad-modal-input', attr: { rows: '3' } });
		if (task.notes) notesArea.value = task.notes;

		// ---- Daily node axis (project multi-day tasks only; TODO has a single task time) ----
		const isMultiDay = !isTodo && !!(task.startDate && task.dueDate && task.startDate !== task.dueDate);
		if (isMultiDay) this.renderNodeAxis(contentEl, task);

		// ---- Buttons ----
		const btns = contentEl.createDiv({ cls: 'ad-modal-btns' });
		btns.createEl('button', { cls: 'ad-modal-btn', text: UI_TEXT.cancel })
			.addEventListener('click', () => this.close());
		btns.createEl('button', { cls: 'ad-modal-btn ad-modal-btn--primary', text: UI_TEXT.save })
			.addEventListener('click', () => {
				const titleEl = contentEl.querySelector('.ad-edit-title') as HTMLInputElement;
				const title = titleEl?.value?.trim() || task.content;
				if (isTodo) {
					void this.saveTodoTask(title, prioSel.value, todoDateInput?.value ?? '', notesArea.value);
					return;
				}
				const nodeNoteEl = contentEl.querySelector('.ad-node-note') as HTMLTextAreaElement;
				// 仅当当前查看的是今日时才把备注区内容作为今日备注写入；查看其它日期时不改动今日备注
				const today = todayStr();
				const nodeNoteVal = this.viewDate === today
					? (nodeNoteEl?.value ?? '')
					: (task.dailyNodes[today]?.n ?? '');
				// 前置任务字段已从详情移除：原样回写既有依赖数据，不改动（依赖图视图继续可用）
				void this.saveTask(title, statusSel?.value ?? task.status, prioSel.value, startInput?.value ?? '', endInput?.value ?? '', notesArea.value, projSel?.value ?? '', parentSel?.value ?? '', typeSel?.value ?? task.type, nodeNoteVal, task.deps ?? []);
			});
	}

	/** 保存独立 TODO：只写 TODO 体系字段，并清理历史遗留的项目任务字段。 */
	private async saveTodoTask(title: string, priority: string, todoDate: string, notes: string): Promise<void> {
		const task = this.opts.task;
		const file = this.app.vault.getAbstractFileByPath(task.sourceFile);
		if (!(file instanceof TFile)) return;

		// ---- Rename file if title changed ----
		const newTitle = title.trim();
		if (newTitle && newTitle !== task.content) {
			const dir = file.path.includes('/') ? file.path.slice(0, file.path.lastIndexOf('/')) : '';
			const newPath = dir ? `${dir}/${newTitle}.md` : `${newTitle}.md`;
			if (!this.app.vault.getAbstractFileByPath(newPath)) {
				await this.app.fileManager.renameFile(file, newPath);
				task.content = newTitle;
				task.id = newPath;
				task.sourceFile = newPath;
			}
		}

		await fmWriteFrontmatter(this.app, file, {
			'TODO': 'true',
			'\u4EFB\u52A1\u65F6\u95F4': todoDate || null,
			'\u4F18\u5148\u7EA7': priority || null,
			'\u5907\u6CE8': notes,
			// 历史遗留的项目任务字段：TODO 模式下顺手清理
			'\u72B6\u6001': null,
			'\u5F00\u59CB\u65E5\u671F': null,
			'\u622A\u6B62\u65E5\u671F': null,
			'\u9879\u76EE': null,
			'\u7236\u4EFB\u52A1': null,
			'\u524D\u7F6E\u4EFB\u52A1': null,
			'\u7C7B\u578B': null,
			'\u91CD\u590D\u89C4\u5219': null,
			'\u63D0\u9192\u65E5\u671F': null,
		});

		task.kind = 'todo';
		task.priority = (priority as TaskPriority) || null;
		task.todoDate = todoDate || null;
		task.notes = notes;
		task.startDate = null;
		task.dueDate = null;
		task.type = '普通';
		task.repeatRule = null;
		task.remindDate = null;
		task.parent = '';
		task.deps = [];
		task.isOverdue = !!task.todoDate && task.todoDate < todayStr() && !task.todoDone;

		this.opts.onSave();
		this.close();
	}

	private async saveTask(title: string, status: string, priority: string, startDate: string, endDate: string, notes: string, project: string, parent: string, type: string, nodeNote: string, deps: string[] = []): Promise<void> {
		const task = this.opts.task;
		const file = this.app.vault.getAbstractFileByPath(task.sourceFile);
		if (!(file instanceof TFile)) return;

		// ---- Rename file if title changed ----
		const newTitle = title.trim();
		if (newTitle && newTitle !== task.content) {
			const dir = file.path.includes('/') ? file.path.slice(0, file.path.lastIndexOf('/')) : '';
			const newPath = dir ? `${dir}/${newTitle}.md` : `${newTitle}.md`;
			if (!this.app.vault.getAbstractFileByPath(newPath)) {
				await this.app.fileManager.renameFile(file, newPath);
				task.content = newTitle;
				task.id = newPath;
				task.sourceFile = newPath;
			}
		}

		// ---- Move to another project folder if changed（独立 TODO 不参与项目迁移） ----
		const rootPath = this.opts.projectsFolder || 'Projects';
		const curFileName = file.path.split('/').pop() || '';
		if (task.kind !== 'todo' && project && project !== task.projectId) {
			const newPath = `${rootPath}/${project}/${curFileName}`;
			if (!this.app.vault.getAbstractFileByPath(newPath)) {
				await this.app.fileManager.renameFile(file, newPath);
				task.projectId = project;
				task.id = newPath;
				task.sourceFile = newPath;
			} else {
				new Notice(t('modal.poNameExists', { name: curFileName }));
				return;
			}
		}

		// ---- 父任务防环：新父任务的祖先链不能包含本任务 ----
		if (parent && parent !== task.content) {
			let cur: string = parent;
			let guard = 0;
			while (cur) {
				if (cur === task.content) {
					new Notice(t('modal.poParentCycle'));
					return;
				}
				const p = this.opts.allTasks.find((tt) => tt.content === cur);
				cur = p ? (p.parent || '') : '';
				if (++guard > 100) break;
			}
		}

		// ---- 前置任务防环：沿依赖链 BFS，若能绕回本任务则成环 ----
		if (deps.length) {
			const seen = new Set<string>();
			const queue = [...deps];
			let cyclic = false;
			while (queue.length) {
				const name = queue.shift()!;
				if (name === task.content) { cyclic = true; break; }
				if (seen.has(name)) continue;
				seen.add(name);
				const dep = this.opts.allTasks.find((tt) => tt.content === name);
				if (dep) queue.push(...(dep.deps || []));
			}
			if (cyclic) {
				new Notice(t('modal.depsCycle'));
				return;
			}
		}

		const content = await this.app.vault.read(file);
		const eol = content.includes('\r\n') ? '\r\n' : '\n';
		const lines = content.split(/\r?\n/);
		let inFM = false;

		// Track whether priority already exists in frontmatter (frontmatter-scoped,
		// avoids false positives from body content containing "优先级:").
		let hasPriority = false;
		let hasType = false;
		let hasParent = false;
		let hasDeps = false;
		let statusLineIdx = -1;

		for (let i = 0; i < lines.length; i++) {
			const line = lines[i];
			if (!line) continue;
			if (line.trim() === '---') { inFM = !inFM; continue; }
			if (!inFM) continue;

			if (line.startsWith('状态:')) {
				lines[i] = `状态: ${status}`;
				statusLineIdx = i;
			} else if (line.startsWith('优先级:')) {
				lines[i] = `优先级: ${yamlScalar(priority)}`;
				hasPriority = true;
			} else if (line.startsWith('类型:')) {
				lines[i] = `类型: ${type}`;
				hasType = true;
			} else if (line.startsWith('父任务:')) {
				lines[i] = parent ? `父任务: ${yamlScalar(parent)}` : '';
				hasParent = true;
			} else if (line.startsWith('前置任务:')) {
				lines[i] = deps.length ? `前置任务: ${JSON.stringify(deps)}` : '';
				hasDeps = true;
			} else if (line.startsWith('项目:')) {
				lines[i] = project ? `项目: ${yamlScalar(project)}` : '';
			} else if (line.startsWith('开始日期:')) {
				lines[i] = `开始日期: ${startDate}`;
			} else if (line.startsWith('截止日期:')) {
				lines[i] = `截止日期: ${endDate}`;
			} else if (line.startsWith('备注:')) {
				lines[i] = `备注: ${yamlScalar(notes)}`;
			}
		}

		// If priority was set but missing from frontmatter, insert after 状态 line.
		// (statusLineIdx is frontmatter-scoped, so we never insert into the body.)
		if (priority && !hasPriority && statusLineIdx >= 0) {
			lines.splice(statusLineIdx + 1, 0, `优先级: ${yamlScalar(priority)}`);
			statusLineIdx++;
		}
		if (type && !hasType && statusLineIdx >= 0) {
			lines.splice(statusLineIdx + 1, 0, `类型: ${type}`);
			statusLineIdx++;
		}
		if (parent && !hasParent && statusLineIdx >= 0) {
			lines.splice(statusLineIdx + 1, 0, `父任务: ${yamlScalar(parent)}`);
			statusLineIdx++;
		}
		if (deps.length && !hasDeps && statusLineIdx >= 0) {
			lines.splice(statusLineIdx + 1, 0, `前置任务: ${JSON.stringify(deps)}`);
			statusLineIdx++;
		}

		// ---- Daily nodes (multi-day check-in) ----
		const today = todayStr();
		const nodes: Record<string, DailyNode> = { ...task.dailyNodes };
		const noteTrim = nodeNote.trim();
		if (this.activeState || noteTrim) {
			nodes[today] = { s: this.activeState ?? 'todo', n: noteTrim };
		} else {
			delete nodes[today];
		}
		// Remove any legacy frontmatter "每日节点:" line (migrated to body block).
		{
			const ni = lines.findIndex((l) => l?.startsWith('每日节点:'));
			if (ni >= 0) lines.splice(ni, 1);
		}

		// ---- 完成时间 (record when whole task status changes) ----
		const wasDone = task.status === '已完成';
		const willDone = status === '已完成';
		if (willDone && !wasDone) {
			// 未完成 → 已完成：写入当前时间
			inFM = false; // reset for a fresh frontmatter scan
			let found = false;
			for (let i = 0; i < lines.length; i++) {
				const line = lines[i];
				if (!line) continue;
				if (line.trim() === '---') { inFM = !inFM; continue; }
				if (!inFM) continue;
				if (line.startsWith('完成时间:')) { lines[i] = `完成时间: ${nowFmt()}`; found = true; break; }
			}
			if (!found) {
				const si = lines.findIndex((l, idx) => {
					// frontmatter-scoped: only consider lines before the closing ---
					return l?.startsWith('状态:') && idx <= (statusLineIdx >= 0 ? statusLineIdx + 2 : lines.length);
				});
				if (si >= 0) lines.splice(si + 1, 0, `完成时间: ${nowFmt()}`);
			}
		} else if (!willDone && wasDone) {
			// 已完成 → 未完成：移除完成时间
			const ci = lines.findIndex((l) => l?.startsWith('完成时间:'));
			if (ci >= 0) lines.splice(ci, 1);
		}

		// ---- Rewrite "## 每日节点" body block ----
		{
			// End of frontmatter
			let fmEnd = 0;
			if (lines[0]?.trim() === '---') {
				for (let i = 1; i < lines.length; i++) {
					if (lines[i]?.trim() === '---') { fmEnd = i; break; }
				}
			}
			// Remove existing block (heading + its node list items / blanks)
			const headIdx = lines.findIndex((l, idx) => idx > fmEnd && /^#{1,6}\s+每日节点\s*$/.test(l ?? ''));
			if (headIdx >= 0) {
				let end = headIdx + 1;
				for (; end < lines.length; end++) {
					const l = (lines[end] ?? '').trim();
					if (l === '') continue;
					if (/^-\s*\d{4}-\d{2}-\d{2}/.test(l)) continue;
					break;
				}
				lines.splice(headIdx, end - headIdx);
			}
			// Append a fresh block at end of file
			const block = serializeDailyNodesBlock(nodes);
			if (block) {
				while (lines.length && (lines[lines.length - 1] ?? '').trim() === '') lines.pop();
				lines.push('', block, '');
			}
		}

		await this.app.vault.modify(file, lines.join(eol));

		// Update task object — only refresh completeTime when the file was actually
		// changed, so memory stays consistent with disk (fixes stale-time bug).
		task.status = status as TaskStatus;
		task.priority = (priority as TaskPriority) || null;
		task.startDate = startDate || null;
		task.dueDate = endDate || null;
		task.notes = notes;
		task.deps = deps;
		task.dailyNodes = nodes;
		if (willDone && !wasDone) {
			task.completeTime = nowFmt();
		} else if (!willDone && wasDone) {
			task.completeTime = null;
		}
		// else: status unchanged → keep original completeTime untouched (memory == disk)

		this.opts.onSave();
		this.close();
	}

	private renderNodeAxis(parent: HTMLElement, task: TaskItem): void {
		const today = todayStr();
		this.viewDate = today;
		const due = task.dueDate!;
		// Axis end depends on completion:
		//  - completed → completion date only: stop at the day it was done.
		//                (early completion ⇒ no cells after; on-time ⇒ at due; late ⇒ extends to the late day)
		//  - pending   → max(due, today): keep overdue pending days visible so they can still be checked in
		const isDone = task.status === '已完成';
		const completeDate = task.completeTime ? task.completeTime.slice(0, 10) : due;
		const axisEnd = isDone ? completeDate : (today > due ? today : due);
		const dates = eachDate(task.startDate!, axisEnd);

		// Side-by-side layout: axis + buttons on the left, day note on the right
		const row = parent.createDiv({ cls: 'ad-node-row' });
		const left = row.createDiv({ cls: 'ad-node-col' });
		const right = row.createDiv({ cls: 'ad-node-col' });

		left.createEl('label', { cls: 'ad-modal-label', text: MODAL_TEXT.dailyNode });
		const axis = left.createDiv({ cls: 'ad-node-axis' });

		// Weekday header (Mon=一 .. Sun=日)
		const head = axis.createDiv({ cls: 'ad-node-axis__head' });
		for (const w of MODAL_TEXT.weekdayShort) head.createSpan({ text: w });

		// Cells aligned to weekday columns
		const grid = axis.createDiv({ cls: 'ad-node-axis__grid' });
		const firstDow = (new Date(task.startDate! + 'T00:00:00').getDay() + 6) % 7;
		for (let i = 0; i < firstDow; i++) grid.createSpan({ cls: 'ad-node-cell ad-node-cell--empty' });

		// Day note (right column) — 标题与内容随「当前查看日期」变化；默认今日
		const noteLabel = right.createEl('label', { cls: 'ad-modal-label' });
		const noteArea = right.createEl('textarea', { cls: 'ad-modal-input ad-node-note', attr: { rows: '4' } });
		const renderNoteFor = (date: string): void => {
			this.viewDate = date;
			noteLabel.textContent = date === today
				? t('modal.todayNote', { date: fmtMD(date) })
				: t('modal.nodeNoteFor', { date: fmtMD(date) });
			const n = task.dailyNodes[date];
			noteArea.value = n ? n.n : '';
			// 仅今日可编辑（保存时写入今日节点）；其它日期只读查看
			noteArea.readOnly = date !== today;
		};

		for (const date of dates) {
			let node = task.dailyNodes[date];
			// For a completed task, the completion day itself counts as done
			// (whole-task completion, even if that day was never checked in individually).
			if (isDone && date === completeDate && node?.s !== 'done') {
				node = { s: 'done', n: node?.n ?? '' };
			}
			const isOverdue = date > due;
			const isCompleteDay = isDone && date === completeDate;
			const cell = grid.createSpan({ cls: 'ad-node-cell' + this.cellClass(date, today, node, isOverdue, isCompleteDay) });
			cell.setAttribute('data-date', date);
			const note = node?.n ? node.n : MODAL_TEXT.noNote;
			const tag = isOverdue ? MODAL_TEXT.overdueTag : '';
			cell.setAttribute('title', `${date} ${weekdayLabel(date)}${tag}\n${note}`);
			// 点击节点 → 右侧查看该日期的备注（默认今日）
			cell.addEventListener('click', () => renderNoteFor(date));
		}

		// Today controls (left column, under the axis)
		const ctrl = left.createDiv({ cls: 'ad-node-ctrl' });
		const doneBtn = ctrl.createEl('button', { cls: 'ad-node-btn', text: MODAL_TEXT.todayDone });
		const skipBtn = ctrl.createEl('button', { cls: 'ad-node-btn', text: MODAL_TEXT.todaySkip });

		const existing = task.dailyNodes[today];
		this.activeState = this.presetTodayNode ?? (existing ? existing.s : undefined);
		renderNoteFor(today);
		if (this.presetTodayNode) window.setTimeout(() => noteArea.focus(), 50);

		const refresh = () => {
			doneBtn.toggleClass('is-active', this.activeState === 'done');
			skipBtn.toggleClass('is-active', this.activeState === 'skip');
			const todayCell = grid.querySelector(`.ad-node-cell[data-date="${today}"]`) as HTMLElement;
			if (todayCell) {
				// 备注区若正查看其它日期，则不参与今日单元格的更新
				const todayNoteVal = this.viewDate === today ? noteArea.value : (task.dailyNodes[today]?.n ?? '');
				const synth = this.activeState ? { s: this.activeState, n: todayNoteVal } : undefined;
				todayCell.className = 'ad-node-cell' + this.cellClass(today, today, synth, today > due, isDone && today === completeDate);
				const tag = today > due ? MODAL_TEXT.overdueTag : '';
				todayCell.setAttribute('title', `${today} ${weekdayLabel(today)}${tag}\n${todayNoteVal ? todayNoteVal : MODAL_TEXT.noNote}`);
			}
		};
		doneBtn.addEventListener('click', () => { this.activeState = this.activeState === 'done' ? undefined : 'done'; refresh(); });
		skipBtn.addEventListener('click', () => { this.activeState = this.activeState === 'skip' ? undefined : 'skip'; refresh(); });
		refresh();
	}

	private cellClass(date: string, today: string, node: DailyNode | undefined, isOverdue: boolean, isCompleteDay: boolean): string {
		// Completion day is always rendered as "done" (已打卡效果), regardless of individual daily node state.
		const s = isCompleteDay ? 'done' : node?.s;
		let c = '';
		if (s === 'done') {
			c = isOverdue ? ' is-done-overdue' : ' is-done';
		} else if (s === 'skip') {
			c = isOverdue ? ' is-skip-overdue' : ' is-skip';
		} else {
			c = isOverdue ? ' is-pending-overdue' : ' is-pending';
		}
		if (date === today) c += ' is-today';
		if (isCompleteDay) c += ' is-complete-day';
		return c;
	}

	private field(labelText: string, build: (wrap: HTMLElement) => void): void {
		const wrap = this.contentEl.createDiv({ cls: 'ad-modal-field' });
		this.label(wrap, labelText);
		build(wrap);
	}

	private label(parent: HTMLElement, text: string): HTMLElement {
		return parent.createEl('label', { cls: 'ad-modal-label', text });
	}

	onClose(): void {
		this.containerEl.closest('.modal-container')?.removeClass('dashboard-modal');
		this.contentEl.empty();
	}
}

/* ---- Module helpers ---- */
function todayStr(): string {
	const d = new Date();
	const p = (n: number) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function nowFmt(): string {
	const d = new Date();
	const p = (n: number) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
function fmtDate(d: Date): string {
	const p = (n: number) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function fmtMD(s: string): string {
	const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
	return m ? `${parseInt(m[2] ?? '0', 10)}/${parseInt(m[3] ?? '0', 10)}` : s;
}
function eachDate(start: string, end: string): string[] {
	const out: string[] = [];
	const s = new Date(start + 'T00:00:00');
	const e = new Date(end + 'T00:00:00');
	for (let d = new Date(s); d <= e; d.setDate(d.getDate() + 1)) out.push(fmtDate(d));
	return out;
}
function weekdayLabel(date: string): string {
	const d = new Date(date + 'T00:00:00').getDay();
	return MODAL_TEXT.weekdayLabel[d] ?? '';
}
