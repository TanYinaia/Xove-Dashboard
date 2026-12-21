import { App, Modal } from 'obsidian';
import { UI_TEXT } from '../constants';
import { t } from '../i18n';

export interface TodoFormData {
	title: string;
	date: string;
	priority: string;
}

interface TodoModalOptions {
	app: App;
	onSave: (data: TodoFormData) => void;
}

const today = (): string => {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** 新增 TODO 弹窗：只填内容、任务日期与优先级；TODO 不归属任何项目。 */
export class TodoModal extends Modal {
	private opts: TodoModalOptions;

	constructor(opts: TodoModalOptions) {
		super(opts.app);
		this.opts = opts;
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.addClass('ad-task-modal');
		this.containerEl.closest('.modal-container')?.addClass('dashboard-modal');
		contentEl.createEl('h3', { cls: 'ad-modal-title', text: t('modal.todoTitle') });

		contentEl.createEl('label', { cls: 'ad-modal-label', text: t('modal.todoName') });
		const titleInput = contentEl.createEl('input', {
			cls: 'ad-modal-input ad-todo-title',
			attr: { type: 'text', placeholder: t('modal.todoNamePlaceholder') },
		});

		const row = contentEl.createDiv({ cls: 'ad-modal-row' });
		const dateCol = row.createDiv({ cls: 'ad-modal-col' });
		dateCol.createEl('label', { cls: 'ad-modal-label', text: t('modal.todoDate') });
		const dateInput = dateCol.createEl('input', { cls: 'ad-modal-input', attr: { type: 'date' } });
		dateInput.value = today();

		const prioCol = row.createDiv({ cls: 'ad-modal-col' });
		prioCol.createEl('label', { cls: 'ad-modal-label', text: t('modal.priority') });
		const prioSel = prioCol.createEl('select', { cls: 'ad-modal-input' });
		prioSel.createEl('option', { text: UI_TEXT.notSet, attr: { value: '' } });
		(['重要且紧急', '重要不紧急', '紧急不重要', '不重要不紧急'] as const).forEach((p) => {
			prioSel.createEl('option', { text: UI_TEXT.prioText(p), attr: { value: p } });
		});

		const btns = contentEl.createDiv({ cls: 'ad-modal-btns' });
		btns.createEl('button', { cls: 'ad-modal-btn', text: UI_TEXT.cancel })
			.addEventListener('click', () => this.close());
		btns.createEl('button', { cls: 'ad-modal-btn ad-modal-btn--primary', text: t('modal.todoCreate') })
			.addEventListener('click', () => {
				const title = titleInput.value.trim();
				if (!title) {
					titleInput.addClass('ad-input-error');
					titleInput.focus();
					return;
				}
				this.opts.onSave({ title, date: dateInput.value || today(), priority: prioSel.value });
				this.close();
			});

		titleInput.focus();
	}

	onClose(): void {
		this.containerEl.closest('.modal-container')?.removeClass('dashboard-modal');
		this.contentEl.empty();
	}
}
