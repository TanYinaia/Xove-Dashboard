import { App, Notice, PluginSettingTab, Setting, TFile, TFolder } from 'obsidian';
import Dashboard from './main';
import type { BoardStage } from './data/opportunityParser';
import { t, setLang, getLang } from './i18n';

export interface BannerSettings {
	imageDataUrl: string | null;
	offsetY: number;
	/** 是否显示顶部横幅区域（封面图）；默认开启 */
	enabled: boolean;
}

export interface QuickCaptureSettings {
	storagePath: string;
	namingPattern: string;
	templateFile: string;
}

export interface DiarySettings {
	storagePath: string;
	namingPattern: string;
	templateFile: string;
}

/** 倒计时卡片自定义事件：事件名称、目标日期与倒计时粒度 */
export interface CountdownSettings {
	/** 事件名称，如「高考」「新年」；文案显示「距离 {eventName} 还有」 */
	eventName: string;
	/** 目标日期，ISO yyyy-mm-dd；非法或留空时回退到「下一年 1 月 1 日」 */
	targetDate: string;
	/** 倒计时粒度（缺省按年）：
	 *  - year：固定目标日，大数字为剩余天数，进度条覆盖「目标日前一年」；
	 *  - month：只取目标日的「日」（1–31）作为每月周期日，自动滚动到下一次（大月不足收敛到月末）；
	 *  - day：以 targetTime（HH:mm）为每日目标时刻，未到点倒计时到今天、过点自动滚到明天，
	 *    大数字为剩余小时，进度条以上一时刻 → 下一时刻的 24h 为周期；
	 *  - week：以 weekday（0–6，周日=0）+ targetTime 为每周目标时刻，自动滚动到下一次，
	 *    大数字为剩余天数，进度条以上一次 → 下一次的 7 天为周期。 */
	mode?: 'year' | 'month' | 'day' | 'week';
	/** 按周模式的目标星期（0=周日 … 6=周六，与 Date.getDay() 一致；缺省 1=周一） */
	weekday?: number;
	/** 按日模式的每日目标时刻 'HH:mm'（24h 制，缺省 '23:59'，等价旧版「倒计时到今天结束」） */
	targetTime?: string;
	/** 是否重复（缺省 false）。
	 *  - year：到达目标日后自动滚动到「下一年的同一天」，按年循环（如月日为 02-29，平年收敛到 02-28）；
	 *  - month / day / week 本身即周期循环，此标记对它们无额外作用（UI 上勾选框锁定为开启）。 */
	repeat?: boolean;
}

/** 番茄钟时长（分钟） */
export interface PomodoroSettings {
	/** 工作时长（分钟），默认 25 */
	workMin: number;
	/** 休息时长（分钟），默认 5 */
	breakMin: number;
}

/** 通用看板的一个阶段（看板列）— 结构定义见 src/data/opportunityParser.ts 的 BoardStage */
export type { BoardStage } from './data/opportunityParser';

/** 「全部项目」页右侧视图的全部 key（顺序即 tab 顺序）；与 ProjectBoard 的 tabDefs 同源 */
export const PO_VIEW_KEYS = ['gantt', 'list', 'calendar', 'kanban', 'deps', 'files', 'stats'] as const;

/**
 * 任务文件隐藏档位：
 *  - off：不隐藏、不过滤；
 *  - tree：仅从文件树隐藏（搜索 / 双链仍能找到，也能正常打开）；
 *  - all：文件树隐藏 + 搜索 / 双链 / 关系图 / 快速切换均排除。
 *  作用范围仅是插件管理的任务文件（项目任务 + TODO），项目文件夹中的其他笔记不受影响；
 *  文件本身始终保留，插件读写不受影响。
 */
export type TaskFileHideMode = 'off' | 'tree' | 'all';

export interface DashboardSettings {
	banner: BannerSettings;
	quickCapture: QuickCaptureSettings;
	diary: DiarySettings;
	todoSourceFolder: string;
	/** 开启后，已完成任务不消失：保留在 TODO 列表中，变灰 + 删除线 */
	todoShowCompleted: boolean;
	/** 任务详情弹窗显示模式：detail（详细，默认，显示全部字段）/ compact（简洁，隐藏所属项目、任务类型、父任务） */
	taskDetailMode: 'detail' | 'compact';
	projectsFolder: string;
	/** 独立 TODO 任务文件夹（不属于任何项目）。
	 *  只写名称（如 `TODO`）或留空时跟随项目根目录 → `<projectsFolder>/TODO`；
	 *  含 `/` 的值视为显式路径。 */
	todoTaskFolder: string;
	/** 是否启用项目功能：关闭后隐藏全部项目/新建项目等入口与项目情况卡片 */
	projectsEnabled: boolean;
	/** 任务文件隐藏档位（默认不隐藏）；详见 TaskFileHideMode */
	taskFileHideMode: TaskFileHideMode;
	/** 插件写入 Obsidian「排除的文件」的路径记录，用于关闭/切换档位时精确清理 */
	taskFileHideFilters: string[];
	currentPoView: string;
	/** 「全部项目」页启用的右侧视图版块；缺省/为空表示全部启用。
	 *  关闭的版块不创建 tab、不渲染面板（懒渲染机制保证零额外性能开销），至少保留一个。 */
	poEnabledViews?: string[];
	poProjectOrder: string[];
	poTaskOrder: string[];
	theme: 'auto' | 'dark' | 'light';
	dashboardTitle: string;
	npdpStages: string[];
	npdpMaxStage: number;
	npdpProgressFilter?: number;
	/** 项目情况卡片阶段文字显示：current = 仅当前阶段，all = 显示全部阶段 */
	npdpStageLabelMode?: 'current' | 'all';
	poGanttStatusFilter?: string[];
	poGanttScale?: 'day' | 'week' | 'month' | 'quarter';
	boardEnabled: boolean;
	boardTitle: string;
	boardStages: BoardStage[];
	opportunityFile: string;
	currentOppView: string;
	/** 首页模块显隐与排序：每个模块一个开关 + 顺序权重 + 比例；重置见「恢复默认布局」 */
	homeModules?: HomeModuleConfig[];
	/** 首页布局数据版本；低于 HOME_LAYOUT_VERSION 时由 main.ts 迁移并重置默认比例 */
	homeLayoutVersion?: number;
	/** 倒计时卡片自定义事件（事件名称 + 目标日期），支持多个（最多 5 个） */
	countdown: CountdownSettings[];
	/** 番茄钟时长（分钟） */
	pomodoro: PomodoroSettings;
	/** 是否显示仪表盘顶部的 [ VAULT PULSE ] 统计条；默认显示 */
	pulseEnabled: boolean;
	/** 笔记统计卡片视图：2d = 平面热力图，3d = 等距天际线（默认） */
	heatmapView: '2d' | '3d';
	/** 笔记统计 3D 聚焦：开启后进入 3D 时由整年全景连续放大到最近 16 周 */
	heatmapFocus: boolean;
	/** 笔记统计取景口径：rolling = 滚动近 12 个月（自适应），year = 完整自然年（1–12 月） */
	heatmapRange: 'rolling' | 'year';
	/** 笔记统计是否排除插件任务笔记（项目文件夹内任务 md + TODO 文件夹） */
	heatmapExcludeTaskNotes: boolean;
	/** 首页「锚点」卡片：收藏的 md 文件路径列表，数组顺序 = 显示/拖拽顺序 */
	anchors: string[];
	/** 界面语言：zh（中英结合，默认）/ en（纯英文） */
	language: 'zh' | 'en';
	/**
	 * 用户上次运行插件时看到的版本号（用于更新日志弹窗）。
	 * 缺省/undefined = 首次安装：不弹窗，直接记为当前版本。
	 */
	lastSeenVersion?: string;
}

/**
 * 首页布局数据版本。
 * 每当「默认比例」发生变更、且需要覆盖用户 data.json 中的旧值时递增。
 * v2：修正 projects（项目情况）为宽 2 高 1；heatmap（笔记统计）最低宽 3 高 1（即 3:1）。
 * v3：默认布局重排为 快捕/todo/进度 各 1×1、本周待办 1×2、项目情况 3×1、笔记统计 3×1、倒计时 1×1。
 */
export const HOME_LAYOUT_VERSION = 3;

/** 首页单个模块的显隐/排序/比例配置 */
export interface HomeModuleConfig {
	id: string;
	enabled: boolean;
	order: number;
	/** 宽度所占网格列数（1-4，4 = 页面最宽），默认 1 */
	cols?: number;
	/** 高度所占网格行比例（与 cols 共同决定卡片比例；如 2×1 为宽卡，1×2 为竖卡），默认 1 */
	rows?: number;
}

export const DEFAULT_SETTINGS: DashboardSettings = {
	banner: { imageDataUrl: null, offsetY: 0, enabled: true },
	quickCapture: {
		storagePath: '00 inbox/速记',
		namingPattern: 'YYYY-MM-DD HH-mm 捕捉',
		templateFile: '',
	},
	diary: {
		storagePath: 'Daily',
		namingPattern: 'YYYY-MM-DD',
		templateFile: '',
	},
	todoSourceFolder: '',
	todoShowCompleted: false,
	taskDetailMode: 'detail',
	projectsFolder: 'Projects',
	todoTaskFolder: 'TODO',
	projectsEnabled: true,
	taskFileHideMode: 'off',
	taskFileHideFilters: [],
	currentPoView: 'gantt',
	poProjectOrder: [],
	poTaskOrder: [],
	theme: 'auto',
	dashboardTitle: '',
	npdpStages: ['立项', '规划', '开发', '测试', '上线'],
	npdpMaxStage: 5,
	npdpProgressFilter: 5,
	npdpStageLabelMode: 'current',
	poGanttStatusFilter: [],
	poGanttScale: 'week',
	boardEnabled: true,
	boardTitle: '灵感收集',
	boardStages: [
		{ id: 'inbox', label: '收集箱', color: '#888780', hasInput: true },
		{ id: 'eval', label: '评估中', color: '#378ADD', hasInput: true },
		{ id: 'doing', label: '进行中', color: '#185FA5', hasInput: true },
		{ id: 'done', label: '已完成', color: '#639922', hasInput: false },
		{ id: 'dropped', label: '已放弃', color: '#E24B4A', hasInput: false },
	],
	opportunityFile: '看板.md',
	currentOppView: 'kanban',
	homeLayoutVersion: HOME_LAYOUT_VERSION,
	countdown: [{ eventName: '2027', targetDate: '2027-01-01' }],
	pomodoro: { workMin: 25, breakMin: 5 },
	pulseEnabled: true,
	heatmapView: '3d',
	heatmapFocus: false,
	heatmapRange: 'rolling',
	heatmapExcludeTaskNotes: false,
	anchors: [],
	language: 'zh',
	homeModules: [
		{ id: 'quick-capture', enabled: true, order: 0, cols: 1, rows: 1 },
		{ id: 'todo', enabled: true, order: 1, cols: 1, rows: 1 },
		{ id: 'progress', enabled: true, order: 2, cols: 1, rows: 1 },
		{ id: 'weekly', enabled: true, order: 3, cols: 1, rows: 2 },
		{ id: 'projects', enabled: true, order: 4, cols: 3, rows: 1 },
		{ id: 'heatmap', enabled: true, order: 5, cols: 3, rows: 1 },
		{ id: 'countdown', enabled: true, order: 6, cols: 1, rows: 1 },
		{ id: 'pomodoro', enabled: true, order: 7, cols: 1, rows: 1 },
		{ id: 'anchors', enabled: true, order: 8, cols: 1, rows: 1 },
		{ id: 'recent', enabled: true, order: 9, cols: 1, rows: 2 },
		{ id: 'calweek', enabled: true, order: 10, cols: 4, rows: 1 },
	],
};

/** 首页模块默认布局（与 DEFAULT_SETTINGS.homeModules 保持一致，供「恢复默认布局」深拷贝） */
export const DEFAULT_HOME_MODULES: HomeModuleConfig[] = [
	{ id: 'quick-capture', enabled: true, order: 0, cols: 1, rows: 1 },
	{ id: 'todo', enabled: true, order: 1, cols: 1, rows: 1 },
	{ id: 'progress', enabled: true, order: 2, cols: 1, rows: 1 },
	{ id: 'weekly', enabled: true, order: 3, cols: 1, rows: 2 },
	{ id: 'projects', enabled: true, order: 4, cols: 3, rows: 1 },
	{ id: 'heatmap', enabled: true, order: 5, cols: 3, rows: 1 },
	{ id: 'countdown', enabled: true, order: 6, cols: 1, rows: 1 },
	{ id: 'pomodoro', enabled: true, order: 7, cols: 1, rows: 1 },
	{ id: 'anchors', enabled: true, order: 8, cols: 1, rows: 1 },
	{ id: 'recent', enabled: true, order: 9, cols: 1, rows: 2 },
	{ id: 'calweek', enabled: true, order: 10, cols: 4, rows: 1 },
];

/* ---- helpers ---- */

function getVaultFolders(app: App): string[] {
	const folders = new Set<string>();
	folders.add('/');
	for (const file of app.vault.getFiles()) {
		if (file instanceof TFile && file.parent && file.parent.path !== '/') {
			folders.add(file.parent.path);
		}
	}
	const root = app.vault.getRoot();
	if (root) collectFolders(root, folders);
	return Array.from(folders).sort();
}

function collectFolders(folder: TFolder, out: Set<string>): void {
	for (const child of folder.children) {
		if (child instanceof TFolder) {
			out.add(child.path);
			collectFolders(child, out);
		}
	}
}

export function addFolderDropdown(setting: Setting, app: App, current: string, onChange: (v: string) => Promise<void>): void {
	setting.addDropdown((dropdown) => {
		const folders = getVaultFolders(app);
		for (const f of folders) dropdown.addOption(f, f);
		if (current && !folders.includes(current)) dropdown.addOption(current, current);
		dropdown.setValue(current);
		dropdown.onChange(async (v) => onChange(v));
	});
}

export class DashboardSettingTab extends PluginSettingTab {
	plugin: Dashboard;

	constructor(app: App, plugin: Dashboard) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		/* ============ 通用 ============ */
		new Setting(containerEl).setName(t('settings.secGeneral')).setHeading();

		new Setting(containerEl)
			.setName(t('settings.languageName'))
			.setDesc(t('settings.languageDesc'))
			.addDropdown((dropdown) => {
				dropdown.addOption('zh', t('settings.langZh'));
				dropdown.addOption('en', t('settings.langEn'));
				dropdown.setValue(this.plugin.settings.language);
				dropdown.onChange(async (v) => {
					const lang = v as 'zh' | 'en';
					this.plugin.settings.language = lang;
					setLang(lang);
					// 看板默认名随语言：未自定义（空或中文默认）时切换为对应语言默认名
					if (!this.plugin.settings.boardTitle || this.plugin.settings.boardTitle === '灵感收集') {
						this.plugin.settings.boardTitle = lang === 'en' ? 'Inspirations' : '灵感收集';
					}
					// 看板文件路径默认名同样随语言：未自定义（仍是内置 zh 默认）时切换
					if (!this.plugin.settings.opportunityFile || this.plugin.settings.opportunityFile === '看板.md') {
						this.plugin.settings.opportunityFile = lang === 'en' ? 'Kanban.md' : '看板.md';
					}
					await this.plugin.saveSettings();
					// 立即重绘设置面板文案 + 重建所有已打开的仪表盘视图
					this.display();
					this.plugin.refreshLanguage();
				});
			});

		new Setting(containerEl)
			.setName(t('settings.theme'))
			.setDesc(t('settings.themeDesc'))
			.addDropdown((dropdown) => {
				dropdown.addOption('auto', t('settings.themeAuto'));

				dropdown.addOption('dark', t('settings.themeDark'));
				dropdown.addOption('light', t('settings.themeLight'));
				dropdown.setValue(this.plugin.settings.theme);
				dropdown.onChange(async (v) => {
					const mode = v as 'auto' | 'dark' | 'light';
					if (mode !== 'auto') {
						// 手动选择深色/浅色时，直接切换 Obsidian 整体外观，仪表盘通过 'auto' 跟随。
						this.plugin.setObsidianTheme(mode);
						this.plugin.settings.theme = 'auto';
						dropdown.setValue('auto');
					} else {
						this.plugin.settings.theme = 'auto';
					}
					await this.plugin.saveSettings();
					this.applyTheme();
				});
			});

		new Setting(containerEl)
			.setName(t('settings.pluginTitle'))
			.setDesc(t('settings.pluginTitleDesc'))
			.addText((tc) => tc
				.setPlaceholder('XOVE DASHBOARD')
				.setValue(this.plugin.settings.dashboardTitle)
				.onChange(async (v) => { this.plugin.settings.dashboardTitle = v; await this.plugin.saveSettings(); this.plugin.refreshDashboardTitle(); }),
			);

		new Setting(containerEl)
			.setName(t('settings.bannerEnable'))
			.setDesc(t('settings.bannerEnableDesc'))
			.addToggle((tg) => tg
				.setValue(this.plugin.settings.banner.enabled)
				.onChange(async (v) => {
					this.plugin.settings.banner.enabled = v;
					await this.plugin.saveSettings();
					this.plugin.refreshBanner();
					this.display();
				}),
			);

		// Vault Pulse 统计条（仪表盘顶部 [ VAULT PULSE ] 笔记统计行）开关
		new Setting(containerEl)
			.setName(t('settings.pulseBar'))
			.setDesc(t('settings.pulseBarDesc'))
			.addToggle((tg) => tg
				.setValue(this.plugin.settings.pulseEnabled !== false)
				.onChange(async (v) => {
					this.plugin.settings.pulseEnabled = v;
					await this.plugin.saveSettings();
					this.plugin.refreshPulse();
				}),
			);

		/* ============ 存储与模板 ============ */
		new Setting(containerEl).setName(t('settings.secStorage')).setHeading();

		// 快速捕捉
		addFolderDropdown(
			new Setting(containerEl).setName(t('settings.captureStoragePath')).setDesc(t('settings.storagePathDesc')),
			this.app,
			this.plugin.settings.quickCapture.storagePath,
			async (v) => { this.plugin.settings.quickCapture.storagePath = v; await this.plugin.saveSettings(); },
		);

		new Setting(containerEl)
			.setName(t('settings.captureNamingRule'))
			.setDesc(t('settings.namingRuleDesc'))
			.addText((tc) => tc
				.setPlaceholder(t('settings.namingPlaceholder'))
				.setValue(this.plugin.settings.quickCapture.namingPattern)
				.onChange(async (v) => { this.plugin.settings.quickCapture.namingPattern = v; await this.plugin.saveSettings(); }),
			);

		new Setting(containerEl)
			.setName(t('settings.captureTemplateFile'))
			.setDesc(t('settings.captureTemplateFileDesc'))
			.addText((tc) => tc
				.setPlaceholder(t('settings.captureTemplatePlaceholder'))
				.setValue(this.plugin.settings.quickCapture.templateFile)
				.onChange(async (v) => {
					this.plugin.settings.quickCapture.templateFile = v.trim();
					await this.plugin.saveSettings();
				}),
			);

		// 新日记
		addFolderDropdown(
			new Setting(containerEl).setName(t('settings.diaryPath')).setDesc(t('settings.diaryPathDesc')),
			this.app,
			this.plugin.settings.diary.storagePath,
			async (v) => { this.plugin.settings.diary.storagePath = v; await this.plugin.saveSettings(); },
		);

		new Setting(containerEl)
			.setName(t('settings.diaryNaming'))
			.setDesc(t('settings.namingRuleDesc'))
			.addText((tc) => tc
				.setPlaceholder('YYYY-MM-DD')
				.setValue(this.plugin.settings.diary.namingPattern)
				.onChange(async (v) => { this.plugin.settings.diary.namingPattern = v; await this.plugin.saveSettings(); }),
			);

		new Setting(containerEl)
			.setName(t('settings.diaryTemplateFile'))
			.setDesc(t('settings.diaryTemplateFileDesc'))
			.addText((tc) => tc
				.setPlaceholder(t('settings.diaryTemplatePlaceholder'))
				.setValue(this.plugin.settings.diary.templateFile)
				.onChange(async (v) => {
					this.plugin.settings.diary.templateFile = v.trim();
					await this.plugin.saveSettings();
				}),
			);

		/* ============ 任务与项目 ============ */
		new Setting(containerEl).setName(t('settings.secTasksProjects')).setHeading();

		// 项目功能总开关：关闭后隐藏全部项目 / 新建项目等入口与项目情况卡片
		new Setting(containerEl)
			.setName(t('settings.projectsEnable'))
			.setDesc(t('settings.projectsEnableDesc'))
			.addToggle((tg) => tg
				.setValue(this.plugin.settings.projectsEnabled !== false)
				.onChange(async (v) => {
					this.plugin.settings.projectsEnabled = v;
					await this.plugin.saveSettings();
					this.plugin.refreshNav();
					this.plugin.refreshHome();
					this.display();
				}),
			);

		// 任务详情
		new Setting(containerEl)
			.setName(t('settings.taskDetailMode'))
			.setDesc(t('settings.taskDetailModeDesc'))
			.addDropdown((dropdown) => {
				dropdown.addOption('detail', t('settings.taskDetailDetailed'));
				dropdown.addOption('compact', t('settings.taskDetailCompact'));
				dropdown.setValue(this.plugin.settings.taskDetailMode);
				dropdown.onChange(async (v) => {
					this.plugin.settings.taskDetailMode = v as 'detail' | 'compact';
					await this.plugin.saveSettings();
				});
			});

		// 项目
		addFolderDropdown(
			new Setting(containerEl).setName(t('settings.projectFolder')).setDesc(t('settings.projectFolderDesc')),
			this.app,
			this.plugin.settings.projectsFolder,
			async (v) => { this.plugin.settings.projectsFolder = v; await this.plugin.saveSettings(); this.plugin.applyTaskFileHide(); },
		);

		// 任务文件隐藏（两档：仅隐藏文件树 / 文件树 + 搜索双链）
		new Setting(containerEl)
			.setName(t('settings.taskFileHideName'))
			.setDesc(t('settings.taskFileHideDesc'))
			.addDropdown((dropdown) => {
				dropdown.addOption('off', t('settings.taskFileHideOff'));
				dropdown.addOption('tree', t('settings.taskFileHideTree'));
				dropdown.addOption('all', t('settings.taskFileHideAll'));
				dropdown.setValue(this.plugin.settings.taskFileHideMode || 'off');
				dropdown.onChange(async (v) => {
					this.plugin.settings.taskFileHideMode = v as TaskFileHideMode;
					await this.plugin.saveSettings();
					this.plugin.applyTaskFileHide();
				});
			});

		new Setting(containerEl)
			.setName(t('settings.ganttGranularity'))
			.setDesc(t('settings.ganttGranularityDesc'))
			.addDropdown((dropdown) => {
				dropdown.addOption('week', t('settings.optWeek'));
				dropdown.addOption('day', t('settings.optDay'));
				dropdown.addOption('month', t('settings.optMonth'));
				dropdown.addOption('quarter', t('settings.optQuarter'));
				dropdown.setValue(this.plugin.settings.poGanttScale || 'week');
			dropdown.onChange(async (v) => {
				this.plugin.settings.poGanttScale = v as 'day' | 'week' | 'month' | 'quarter';
				await this.plugin.saveSettings();
			});
		});

		// 「全部项目」页右侧启用的视图版块（甘特/列表/日历/看板/依赖图/文件/统计）
		new Setting(containerEl)
			.setName(t('settings.poViewsName'))
			.setDesc(t('settings.poViewsDesc'))
			.setHeading();
		const poViewLabelKeys: Record<string, string> = {
			gantt: 'ui.poGantt', list: 'ui.poList', calendar: 'ui.poCalendar', kanban: 'ui.poKanban',
			deps: 'ui.poDeps', files: 'ui.poFiles', stats: 'ui.poStats',
		};
		const poViewChips = containerEl.createDiv({ cls: 'dashboard-po-views' });
		const allViews = PO_VIEW_KEYS as readonly string[];
		// 缺省（未配置/空数组）视为全部启用
		const getEnabledViews = (): Set<string> => {
			const saved = this.plugin.settings.poEnabledViews;
			return new Set(saved && saved.length ? saved.filter((k) => allViews.includes(k)) : allViews);
		};
		for (const key of allViews) {
			const chip = poViewChips.createEl('label', { cls: 'dashboard-po-view' });
			const cb = chip.createEl('input', { type: 'checkbox' });
			cb.checked = getEnabledViews().has(key);
			chip.createSpan({ text: t(poViewLabelKeys[key]) });
			cb.addEventListener('change', () => {
				void (async () => {
				const cur = getEnabledViews();
				if (cb.checked) cur.add(key);
				else {
					// 至少保留一个视图：拒绝取消最后一个并提示
					if (cur.size <= 1) {
						cb.checked = true;
						new Notice(t('settings.poViewsKeepOne'));
						return;
					}
					cur.delete(key);
				}
				// 按 canonical 顺序落盘，全选时也显式存全量（语义清晰、无歧义）
				this.plugin.settings.poEnabledViews = allViews.filter((k) => cur.has(k));
				await this.plugin.saveSettings();
				})();
			});
		}

		/* ============ 看板 ============ */
		new Setting(containerEl).setName(t('settings.secBoard')).setHeading();

		new Setting(containerEl)
			.setName(t('settings.boardEnable'))
			.setDesc(t('settings.boardEnableDesc'))
			.addToggle((t) => t
				.setValue(this.plugin.settings.boardEnabled)
				.onChange(async (v) => {
					this.plugin.settings.boardEnabled = v;
					await this.plugin.saveSettings();
					// 让所有已打开的仪表盘视图立即同步显示/隐藏看板入口，无需重启
					this.plugin.refreshNav();
					this.display();
				}),
			);

		// 看板相关设置项容器：看板关闭时整体折叠隐藏（联动）
		const boardOptions = containerEl.createDiv({ cls: 'dashboard-board-options' });
		if (!this.plugin.settings.boardEnabled) boardOptions.hide();

		new Setting(boardOptions)
			.setName(t('settings.boardName'))
			.setDesc(t('settings.boardNameDesc'))
			.addText((tc) => tc
				.setPlaceholder(t('settings.boardNamePlaceholder'))
				.setValue(this.plugin.settings.boardTitle)
				.onChange(async (v) => {
					this.plugin.settings.boardTitle = v.trim() || t('settings.boardNamePlaceholder');
					await this.plugin.saveSettings();
					this.plugin.refreshNav();
				}),
			);

		new Setting(boardOptions)
			.setName(t('settings.boardFile'))
			.setDesc(t('settings.boardFileDesc'))
			.addText((tc) => tc
				.setPlaceholder(t('settings.boardFilePlaceholder'))
				.setValue(this.plugin.settings.opportunityFile)
				.onChange(async (v) => {
					// 适配用户输入：不带 .md 后缀时自动补，已带则原样保留（兼容旧数据）
					const raw = v.trim();
					if (!raw) {
						this.plugin.settings.opportunityFile = getLang() === 'en' ? 'Kanban.md' : '看板.md';
					} else {
						this.plugin.settings.opportunityFile = raw.toLowerCase().endsWith('.md') ? raw : raw + '.md';
					}
					await this.plugin.saveSettings();
				}),
			);

		/* ============ 阶段管道 ============ */
		new Setting(containerEl).setName(t('settings.secPipeline')).setHeading();

		// 看板阶段（折叠组）：看板关闭时整体折叠隐藏（联动）
		const boardStagesWrap = containerEl.createEl('details', { cls: 'dashboard-collapse dashboard-collapse--board' });
		if (!this.plugin.settings.boardEnabled) boardStagesWrap.hide();
		boardStagesWrap.createEl('summary', { text: t('settings.boardStageGroup') });

		new Setting(boardStagesWrap)
			.setName(t('settings.stageCount'))
			.setDesc(t('settings.stageCountDesc'))
			.addDropdown((dropdown) => {
				for (const n of [4, 5, 6]) dropdown.addOption(String(n), t('settings.stageCountOption', { n }));
				dropdown.setValue(String(this.plugin.settings.boardStages.length));
				dropdown.onChange(async (v) => {
					const newCount = parseInt(v);
					const cur = this.plugin.settings.boardStages;
					if (newCount > cur.length) {
						let i = cur.length;
						while (this.plugin.settings.boardStages.length < newCount) {
							this.plugin.settings.boardStages.push({ id: `stage${i + 1}`, label: `阶段${i + 1}`, color: '#888780', hasInput: false });
							i++;
						}
					} else {
						this.plugin.settings.boardStages = cur.slice(0, newCount);
					}
					await this.plugin.saveSettings();
					// 让已打开的机会页阶段列立即同步（无需切页）
					this.plugin.refreshNav();
					this.display();
					// 改动数量后展开折叠组，便于继续编辑新阶段
					this.containerEl.querySelector('.dashboard-collapse--board')?.setAttribute('open', '');
				});
			});

		for (let i = 0; i < this.plugin.settings.boardStages.length; i++) {
			const idx = i;
			const st = this.plugin.settings.boardStages[idx];
			new Setting(boardStagesWrap)
				.setName(t('settings.stageLabel', { n: idx + 1 }))
				.setDesc(t('settings.stageNameDescFull', { n: idx + 1 }))
				.addText((tc) => tc
					.setPlaceholder(t('settings.stageNamePlaceholder', { n: idx + 1 }))
					.setValue(st?.label ?? '')
					.onChange(async (v) => { this.plugin.settings.boardStages[idx].label = v; await this.plugin.saveSettings(); this.plugin.refreshNav(); }),
				)
				.addText((tc) => tc
					.setPlaceholder('#888780')
					.setValue(st?.color ?? '')
					.onChange(async (v) => { this.plugin.settings.boardStages[idx].color = v.trim() || '#888780'; await this.plugin.saveSettings(); this.plugin.refreshNav(); }),
				)
				.addToggle((tg) => tg
					.setTooltip(t('settings.stageHasInputTooltip'))
					.setValue(st?.hasInput ?? false)
					.onChange(async (v) => { this.plugin.settings.boardStages[idx].hasInput = v; await this.plugin.saveSettings(); }),
				);
		}

		// 项目管道阶段（折叠组）
		const pipelineWrap = containerEl.createEl('details', { cls: 'dashboard-collapse dashboard-collapse--pipeline' });
		pipelineWrap.createEl('summary', { text: t('settings.pipelineStageGroup') });

		new Setting(pipelineWrap)
			.setName(t('settings.pipelineCount'))
			.setDesc(t('settings.pipelineCountDesc'))
			.addDropdown((dropdown) => {
				for (const n of [4, 5, 6, 7, 8]) {
					dropdown.addOption(String(n), t('settings.stageCountOption', { n }));
				}
				dropdown.setValue(String(this.plugin.settings.npdpMaxStage));
				dropdown.onChange(async (v) => {
					const newCount = parseInt(v);
					const current = this.plugin.settings.npdpStages;
					if (newCount > current.length) {
						while (this.plugin.settings.npdpStages.length < newCount) {
							this.plugin.settings.npdpStages.push(`阶段${this.plugin.settings.npdpStages.length + 1}`);
						}
					} else {
						this.plugin.settings.npdpStages = current.slice(0, newCount);
					}
					this.plugin.settings.npdpMaxStage = newCount;
					await this.plugin.saveSettings();
					this.display();
					// 改动数量后展开折叠组，便于继续编辑新阶段
					this.containerEl.querySelector('.dashboard-collapse--pipeline')?.setAttribute('open', '');
					// 刷新主页项目情况卡片（阶段名称/数量变化需同步）
					this.plugin.refreshHome();
				});
			});

		for (let i = 0; i < this.plugin.settings.npdpStages.length; i++) {
			const idx = i;
			new Setting(pipelineWrap)
				.setName(t('settings.stageName', { n: idx + 1 }))
				.setDesc(t('settings.stageNameDesc', { n: idx + 1 }))
				.addText((tc) => tc
					.setPlaceholder(t('settings.stageNamePlaceholder', { n: idx + 1 }))
					.setValue(this.plugin.settings.npdpStages[idx] ?? '')
					.onChange(async (v) => {
						this.plugin.settings.npdpStages[idx] = v;
						await this.plugin.saveSettings();
						// 刷新主页项目情况卡片（阶段名称变化需同步）
						this.plugin.refreshHome();
					}),
				);
		}

		/* ============ 关于 ============ */
		new Setting(containerEl).setName(t('settings.secAbout')).setHeading();

		new Setting(containerEl)
			.setName(t('settings.aboutVersion'))
			.setDesc(this.plugin.manifest?.version ? 'v' + this.plugin.manifest.version : '');
	}

	private applyTheme(): void {
		const t = this.plugin.settings.theme;
		const effective = t === 'auto'
			? (document.body.classList.contains('theme-light') ? 'light' : 'dark')
			: t;
		// Refresh every open dashboard view (not just the foreground one), so a
		// theme switch in Settings applies immediately to all of them.
		this.app.workspace.getLeavesOfType('dashboard-view').forEach((leaf) => {
			leaf.view?.containerEl?.querySelector('.dashboard-plugin')?.setAttribute('data-theme', effective);
		});
		// Fallback for any stray element still in the DOM.
		document.querySelectorAll('.dashboard-plugin').forEach((el) => el.setAttribute('data-theme', effective));
		this.plugin.refreshThemeButtons();
	}
}
