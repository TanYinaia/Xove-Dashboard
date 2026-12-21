import { Plugin, TFile, TFolder, Notice } from 'obsidian';
import { DEFAULT_SETTINGS, DEFAULT_HOME_MODULES, HOME_LAYOUT_VERSION, DashboardSettings, DashboardSettingTab, CountdownSettings } from './settings';
import { DashboardView, VIEW_TYPE } from './views/DashboardView';
import type { BoardStage } from './data/opportunityParser';
import { setLang, getLang, t, type Lang } from './i18n';
import { POMO_SOUND_B64 } from './data/pomoSound';
import { CHANGELOG, CHANGELOG_ORDER } from './changelog';
import { UpdateLogModal } from './views/UpdateLogModal';
import { WelcomeModal } from './views/WelcomeModal';
import { todayStr } from './data/taskLogic';
import { todoTaskFolderCandidates } from './data/taskStore';
import {
	appendPomoRecord, nextRoundFor, readPomoRecords, writePomoRecords,
	type PomoFileAdapter, type PomoRecord,
} from './data/pomoStats';

/** 番茄钟运行时状态（与主页卡片共享，状态栏实时显示） */
export interface PomoState {
	mode: 'work' | 'break';
	/** 是否已开始过（开始后状态栏才显示） */
	started: boolean;
	running: boolean;
	/** 运行中时的结束时间戳（ms） */
	endTime: number;
	/** 未运行时的剩余时长（ms） */
	remaining: number;
}

/** 持久化所需的最小文件系统能力（Obsidian 的 DataAdapter 结构性满足） */
interface VaultFs {
	exists(path: string): Promise<boolean>;
	read(path: string): Promise<string>;
	write(path: string, data: string): Promise<void>;
	mkdir(path: string): Promise<void>;
}

export default class Dashboard extends Plugin {
	settings!: DashboardSettings;

	/** 设置页实例（外部 data.json 变更后若设置页正打开，刷新其表单） */
	private settingTab?: DashboardSettingTab;

	/** 番茄钟运行时状态（主页卡片与状态栏共用同一数据源） */
	pomoState: PomoState = {
		mode: 'work',
		started: false,
		running: false,
		endTime: 0,
		remaining: 25 * 60 * 1000,
	};

	private pomoStatusEl: HTMLElement | null = null;
	/** 状态栏当前是否已显示 / 已写入的文案：避免未开始时每 500ms 重复 hide + setText */
	private pomoStatusShown = false;
	private pomoStatusText = '';
	/** 番茄钟提示音实例：在用户点击开始（有手势）时预热，规避浏览器的自动播放限制 */
	private pomoAudio: HTMLAudioElement | null = null;
	/** 专注记录内存缓存（会话内共享，避免每轮番茄都重读 pomodoro.json） */
	private pomoRecords: PomoRecord[] | null = null;
	private pomoRecordsLoading: Promise<PomoRecord[]> | null = null;
	/** 记录写入串行化：上一笔尚未落盘时，下一笔排队等待，避免交错覆盖 */
	private pomoWriteChain: Promise<void> = Promise.resolve();

	/* ---- 任务文件隐藏 ----
	 * 只作用于插件管理的任务文件（项目文件夹内带任务 frontmatter 的 md + TODO 文件夹），
	 * 项目文件夹里的其他笔记照常显示。两档都会从文件树隐藏任务文件（给节点打标记类）；
	 * 「完全隐藏」档额外写入 Obsidian 内置的「排除的文件」（userIgnoreFilters），
	 * 让搜索 / 双链 / 关系图 / 快速切换也找不到。Obsidian 无公开 API 可隐藏文件树条目，
	 * 这层是界面级实现，界面结构大改时可能失效，已做错误隔离，不影响插件数据读取。 */
	/** 当前隐藏的任务文件路径（tree / all 两档都用于文件树标记与建议过滤） */
	private hiddenTaskPaths = new Set<string>();
	/** TODO 文件夹真实路径（新位置 + 兼容旧位置）；其下全部是任务文件，可整夹隐藏 */
	private hiddenTodoRoots: string[] = [];
	private taskFileObserver: MutationObserver | null = null;
	private taskFileObservedRoot: HTMLElement | null = null;
	private taskFileApplyTimer: number | null = null;
	/** 「排除的文件」接口不可用的提示只弹一次 */
	private taskFileApiWarned = false;
	/** 已包装的建议源（快速切换 / 编辑器双链建议）；卸载时还原，避免污染 Obsidian 全局原型 */
	private suggestionPatches: Array<{ target: Record<string, unknown>; hadOwn: boolean; orig: unknown }> = [];

	async onload(): Promise<void> {
		await this.loadSettings();

		this.registerView(VIEW_TYPE, (leaf) => new DashboardView(leaf, this));

		this.addRibbonIcon('layout-dashboard', 'Xove dashboard', () => {
			void this.activateView();
		});

		this.addCommand({
			id: 'open-dashboard',
			name: 'Open dashboard',
			callback: () => {
				void this.activateView();
			},
		});

		this.addSettingTab(this.settingTab = new DashboardSettingTab(this.app, this));
		this.setupAnchors();
		this.setupTaskFileHiding();
		this.watchExternalSettings();

		// 番茄钟状态栏：右下角显示 🍅/☕ + 剩余时间（未开始时不显示）
		this.pomoStatusEl = this.addStatusBarItem();
		this.pomoStatusEl.addClass('ad-pomo-status');
		this.pomoStatusEl.hide();
		this.registerInterval(window.setInterval(() => this.tickPomoStatusBar(), 500));

		// 更新日志弹窗：非首次启动且版本有更新时提示（延迟到渲染完成后，不阻塞启动）
		void this.maybeShowUpdateModal();
	}

	/** 状态栏每 500ms 刷新一次剩余时间 */
	private tickPomoStatusBar(): void {
		if (!this.pomoStatusEl) return;
		const s = this.pomoState;
		if (!s.started) {
			// 未开始时常驻 interval 仍会跑，但没必要每 500ms 重复写 DOM
			if (this.pomoStatusShown) {
				this.pomoStatusEl.hide();
				this.pomoStatusEl.setText('');
				this.pomoStatusShown = false;
				this.pomoStatusText = '';
			}
			return;
		}
		const left = s.running ? s.endTime - Date.now() : s.remaining;
		const icon = s.mode === 'work' ? '🍅' : '☕';
		const text = `${icon} ${this.pomoFmt(left)}`;
		if (!this.pomoStatusShown) {
			this.pomoStatusEl.show();
			this.pomoStatusShown = true;
		}
		if (text !== this.pomoStatusText) {
			this.pomoStatusEl.setText(text);
			this.pomoStatusText = text;
		}
	}

	private pomoFmt(ms: number): string {
		const total = Math.max(0, Math.ceil(ms / 1000));
		const m = Math.floor(total / 60);
		const sec = total % 60;
		return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
	}

	/** 用户在点击「开始」的交互手势中调用：预热音频实例，让后续到点提示音不被浏览器拦截 */
	warmPomoAudio(): void {
		try {
			if (this.pomoAudio) return;
			const audio = new Audio(`data:audio/mpeg;base64,${POMO_SOUND_B64}`);
			audio.preload = 'auto';
			audio.muted = true;
			this.pomoAudio = audio;
			// 在用户手势内静音播放一次以解锁后续自动播放，随后立即静音暂停（不打扰用户）
			void audio.play().catch(() => { /* 预热失败静默：到点可能无声，但不影响计时 */ });
			window.setTimeout(() => {
				audio.muted = false;
				audio.currentTime = 0;
				audio.pause();
			}, 150);
		} catch { /* 无声环境直接忽略 */ }
	}

	/** 番茄钟到点播放提示音（内嵌 mp3，零网络依赖） */
	playPomoSound(): void {
		try {
			if (!this.pomoAudio) this.warmPomoAudio();
			if (!this.pomoAudio) return;
			const audio = this.pomoAudio;
			audio.currentTime = 0;
			void audio.play().catch(() => { /* 播放失败静默 */ });
		} catch { /* 声音是尽力而为，失败不影响计时 */ }
	}

	/** 插件目录（pomodoro.json 与 data.json 同层）；manifest.dir 缺失时按 configDir 推导 */
	pluginDir(): string {
		if (this.manifest.dir) return this.manifest.dir;
		const configDir = (this.app.vault as unknown as { configDir?: string }).configDir ?? '.obsidian';
		return `${configDir}/plugins/${this.manifest.id}`;
	}

	private pomoFs(): VaultFs {
		return this.app.vault.adapter;
	}

	/**
	 * 读取专注记录（首次读取后走内存缓存，供统计页使用）。
	 * 无历史文件 / 文件损坏 → 空数组，从零开始积累，无迁移负担。
	 */
	async getPomoRecords(): Promise<PomoRecord[]> {
		if (this.pomoRecords) return this.pomoRecords;
		if (!this.pomoRecordsLoading) {
			this.pomoRecordsLoading = readPomoRecords(this.pomoFs(), this.pluginDir())
				.then((r) => {
					this.pomoRecords = r;
					return r;
				})
				.catch(() => {
					this.pomoRecords = [];
					return this.pomoRecords;
				});
		}
		return this.pomoRecordsLoading;
	}

	/**
	 * 完成一轮工作 → 追加一条专注记录到插件目录 pomodoro.json（保留最近 365 天）。
	 * best-effort：失败只打日志，不影响计时与提示。
	 *
	 * @param ms     本次专注时长（ms）
	 * @param ts     完成时刻（默认取当前时间；补记跨关闭的会话时传实际结束时间）
	 * @returns 本次记录（供调用方刷新统计），失败时返回 null
	 */
	async recordPomoSession(ms: number, ts: number = Date.now()): Promise<PomoRecord | null> {
		try {
			if (!(ms > 0)) return null;
			const records = await this.getPomoRecords();
			const record: PomoRecord = { ts, ms, round: nextRoundFor(records, ts) };
			const next = appendPomoRecord(records, record, new Date(ts));
			this.pomoRecords = next;
			// 串行写：并发完成（极端场景）时排队落盘，避免后写覆盖先写
			const fs = this.pomoFs();
			const dir = this.pluginDir();
			this.pomoWriteChain = this.pomoWriteChain
				.then(() => writePomoRecords(fs, dir, next))
				.catch((err) => console.error('[Dashboard] failed to save pomodoro.json', err));
			await this.pomoWriteChain;
			return record;
		} catch (err) {
			console.error('[Dashboard] failed to record pomodoro session', err);
			return null;
		}
	}

	onunload(): void {
		// 插件停用：清理界面标记与「排除的文件」中由本插件写入的条目
		this.taskFileObserver?.disconnect();
		this.taskFileObserver = null;
		this.taskFileObservedRoot = null;
		if (this.taskFileApplyTimer !== null) {
			window.clearTimeout(this.taskFileApplyTimer);
			this.taskFileApplyTimer = null;
		}
		this.clearTaskFileDomMarks();
		this.restoreSuggestionPatches();
		const tracked = Array.isArray(this.settings.taskFileHideFilters) ? this.settings.taskFileHideFilters : [];
		this.writeTaskFileSearchFilters([], tracked);
	}

	/**
	 * 更新日志弹窗：首次安装（无 lastSeenVersion）不弹；
	 * 否则比较 (lastSeenVersion, 当前版本] 之间的 CHANGELOG 条目，有则弹窗展示并落盘最新版本。
	 */
	private async maybeShowUpdateModal(): Promise<void> {
		const current = this.manifest.version;
		const lastSeen = this.settings.lastSeenVersion;
		if (!lastSeen) {
			// 首次安装：延迟弹「欢迎」介绍功能与上手，并把版本号记为本版，之后不再弹
			this.settings.lastSeenVersion = current;
			await this.saveSettings();
			window.setTimeout(() => {
				new WelcomeModal(this.app).open();
			}, 600);
			return;
		}
		const lastIdx = CHANGELOG_ORDER.findIndex((v) => v === lastSeen);
		const curIdx = CHANGELOG_ORDER.findIndex((v) => v === current);
		if (lastIdx < 0 || curIdx < 0 || curIdx <= lastIdx) {
			// 版本不在已知变更表中（如 lastSeen 晚于当前）→ 无需弹窗，只更新记号
			if (this.settings.lastSeenVersion !== current) {
				this.settings.lastSeenVersion = current;
				await this.saveSettings();
			}
			return;
		}
		const entries: { version: string; text: string }[] = [];
		const lang = getLang();
		for (const v of CHANGELOG_ORDER.slice(lastIdx + 1, curIdx + 1)) {
			const entry = CHANGELOG[v];
			if (!entry) continue;
			entries.push({ version: v, text: lang === 'en' ? entry.en : entry.zh });
		}
		// 延迟到插件渲染完成后弹出，避免阻塞启动（对应「插件加载速度慢」提示）
		window.setTimeout(() => {
			new UpdateLogModal(this.app, entries, current).open();
		}, 600);
		this.settings.lastSeenVersion = current;
		await this.saveSettings();
	}

	async loadSettings(): Promise<void> {
		const loaded = ((await this.loadData()) ?? {}) as Partial<DashboardSettings> & {
			quickCapture?: { templateFolder?: string; templateFile?: string };
			diary?: { templateFolder?: string; templateFile?: string };
		};
		// ⚠️ 必须在 Object.assign 之前取原始版本号：合并后缺失字段会被默认值填成最新版，
		//    迁移判断就永远不会触发（老用户的错误比例将无法被纠正）。
		const storedLayoutVersion = typeof loaded.homeLayoutVersion === 'number' ? loaded.homeLayoutVersion : 0;
		this.settings = Object.assign({}, DEFAULT_SETTINGS, loaded);
		// 迁移：旧版「模板文件夹 + 模板文件名」合并为「模板文件（完整路径）」
		for (const key of ['quickCapture', 'diary'] as const) {
			const grp = loaded[key];
			if (grp && grp.templateFolder && grp.templateFile && !grp.templateFile.includes('/') && !grp.templateFile.endsWith('.md')) {
				(this.settings[key] as { templateFile: string }).templateFile = `${grp.templateFolder}/${grp.templateFile}`;
			}
		}
		// 归一化首页模块布局：旧版数据可能缺失 cols/rows 字段，导致所有卡片回退为 1:1
		// 且比例/顺序无法持久化。此处补全缺失字段、补齐新增模块，并按需执行版本迁移。
		this.normalizeHomeModules(storedLayoutVersion);
		// 迁移看板阶段结构：旧数据用 kind(终态)，新结构用 hasInput(是否启用输入框)。
		this.normalizeBoardStages();
		// 同步 i18n 模块的语言状态（zh=中英结合默认 / en=纯英文）。
		// 首次安装（data.json 无 language 字段）跟随 Obsidian 界面语言，而非固定中文。
		this.applyStartupLang(loaded.language);
		// 向后兼容迁移：倒计时单对象→数组、banner 增加 enabled、看板默认名随语言
		this.normalizeSettings();
	}

	/**
	 * 初始化 i18n 语言：
	 * - 用户在设置中已选择过语言（data.json 含 language 字段）→ 沿用该选择；
	 * - 首次安装（无 language 字段）→ 跟随 Obsidian 界面语言，
	 *   中文界面用 zh，其余一律用 en；检测为 en 时落盘，避免下次启动回退。
	 */
	private applyStartupLang(storedLang: unknown): void {
		if (storedLang === 'zh' || storedLang === 'en') {
			setLang(storedLang);
			return;
		}
		const detected: Lang = this.detectObsidianLang();
		this.settings.language = detected;
		setLang(detected);
		if (detected !== 'zh') void this.saveSettings();
	}

	/**
	 * 探测 Obsidian 界面语言。
	 * navigator.language 反映的是系统/浏览器语言，可能是中文系统 + 英文 Obsidian 的错位组合，
	 * 不可作唯一依据。Obsidian 内置 moment 的 locale 跟随实际界面语言，优先使用；navigator 仅作回退。
	 */
	private detectObsidianLang(): Lang {
		try {
			const momentLocale = (window as unknown as { moment?: { locale?: () => string } }).moment?.locale?.();
			if (typeof momentLocale === 'string' && momentLocale) {
				return /^zh/i.test(momentLocale) ? 'zh' : 'en';
			}
		} catch { /* moment 未挂载时走回退 */ }
		return /^zh/i.test(navigator.language || '') ? 'zh' : 'en';
	}

	/**
	 * 归一化 + 迁移首页模块布局，保证 homeModules 始终是一份完整可用的数据：
	 * 1. 缺失/损坏 → 直接用默认布局；
	 * 2. 补齐新增模块（老 data.json 不含新卡片时不会「丢卡」）；
	 * 3. 修正非法的 cols/rows/order/enabled；
	 * 4. 版本迁移：storedVersion < HOME_LAYOUT_VERSION 时，把 cols/rows 重置为最新默认值
	 *    （保留用户的显隐与排序）。此前比例功能存在 bug 从未真正落盘，故一次性纠正是安全的。
	 */
	private normalizeHomeModules(storedVersion: number): void {
		const defaults = new Map(DEFAULT_HOME_MODULES.map((m) => [m.id, m]));
		let hm = this.settings.homeModules;
		let changed = false;

		if (!Array.isArray(hm) || hm.length === 0) {
			hm = DEFAULT_HOME_MODULES.map((m) => ({ ...m }));
			this.settings.homeModules = hm;
			changed = true;
		}

		// 剪枝已下线的模块（如旧版「专注统计」周卡 pomostat，其能力已并入番茄统计页）
		const beforePrune = hm.length;
		hm = hm.filter((m) => defaults.has(m.id));
		if (hm.length !== beforePrune) { this.settings.homeModules = hm; changed = true; }

		// 补齐 data.json 中缺失的模块（版本升级新增卡片时不丢卡）
		for (const d of DEFAULT_HOME_MODULES) {
			if (!hm.some((m) => m.id === d.id)) {
				hm.push({ ...d, order: hm.length });
				changed = true;
			}
		}

		const migrate = storedVersion < HOME_LAYOUT_VERSION;
		for (const m of hm) {
			const d = defaults.get(m.id);
			const dc = d?.cols ?? 1;
			const dr = d?.rows ?? 1;
			// 迁移：强制回到最新默认比例（仅比例，显隐/顺序保留）
			if (migrate && d) {
				if (m.cols !== dc || m.rows !== dr) { m.cols = dc; m.rows = dr; changed = true; }
			}
			if (typeof m.cols !== 'number' || !Number.isFinite(m.cols) || m.cols < 1 || m.cols > 4) { m.cols = dc; changed = true; }
			if (typeof m.rows !== 'number' || !Number.isFinite(m.rows) || m.rows < 1 || m.rows > 4) { m.rows = dr; changed = true; }
			if (typeof m.order !== 'number' || !Number.isFinite(m.order)) { m.order = 0; changed = true; }
			if (typeof m.enabled !== 'boolean') { m.enabled = true; changed = true; }
		}

		// order 去重并压实为 0..n-1，避免相同 order 导致排序不稳定（表现为「顺序时好时坏」）
		const sorted = [...hm].sort((a, b) => a.order - b.order);
		sorted.forEach((m, i) => {
			if (m.order !== i) { m.order = i; changed = true; }
		});

		if (this.settings.homeLayoutVersion !== HOME_LAYOUT_VERSION) {
			this.settings.homeLayoutVersion = HOME_LAYOUT_VERSION;
			changed = true;
		}
		if (changed) void this.saveSettings();
	}

	/**
	 * 迁移看板阶段结构（向后兼容旧 data.json）：
	 * 旧结构 BoardStage 含 kind(终态)，新结构改为 hasInput(是否在该阶段启用输入框)。
	 * 迁移规则：由旧 kind 推导 hasInput（终态 done/dropped → false，其余 → true），
	 * 随后删除 kind 字段，保证旧数据无缝升级且不丢失任何阶段。
	 */
	private normalizeBoardStages(): void {
		const defs = DEFAULT_SETTINGS.boardStages;
		let stages = this.settings.boardStages;
		let changed = false;

		if (!Array.isArray(stages) || stages.length === 0) {
			stages = defs.map((s) => ({ ...s }));
			this.settings.boardStages = stages;
			changed = true;
		}

		for (const st of stages) {
			if (!st || typeof st !== 'object') continue;
			const raw = st as BoardStage & { kind?: string };
			if ('kind' in raw) {
				// 旧数据：由 kind 推导 hasInput，再删除 kind
				if (typeof raw.hasInput !== 'boolean') {
					raw.hasInput = raw.kind === 'done' || raw.kind === 'dropped' ? false : true;
				}
				delete (raw as { kind?: string }).kind;
				changed = true;
			} else if (typeof raw.hasInput !== 'boolean') {
				raw.hasInput = true;
				changed = true;
			}
		}

		if (changed) void this.saveSettings();
	}

	/** 向后兼容迁移（旧 data.json 升级，不丢数据）：
	 *  1. 倒计时由「单对象」升级为「数组」（最多 5 个）；
	 *  2. banner 增加 enabled 开关，旧数据默认开启；
	 *  3. 看板默认名随语言：中文默认「灵感收集」，英文默认「Inspirations」。
	 */
	private normalizeSettings(): void {
		let changed = false;

		// 1) 倒计时：单对象 → 数组（最多 5 个，且每个结构合法）
		const cd = this.settings.countdown as unknown;
		if (!Array.isArray(cd)) {
			const single = (cd && typeof cd === 'object')
				? (cd as CountdownSettings)
				: { eventName: '2027', targetDate: '2027-01-01' };
			this.settings.countdown = [single];
			changed = true;
		} else {
			let arr = cd as CountdownSettings[];
			if (arr.length > 5) { arr = arr.slice(0, 5); changed = true; }
			const valid = arr.filter((c) => c && typeof c === 'object' && typeof (c).eventName === 'string');
			if (valid.length !== arr.length || arr.length === 0) {
				this.settings.countdown = valid.length ? valid : [{ eventName: '2027', targetDate: '2027-01-01' }];
				changed = true;
			}
		}

		// 2) banner.enabled：旧数据缺失时默认开启
		if (typeof this.settings.banner?.enabled !== 'boolean') {
			this.settings.banner = { ...(this.settings.banner || { imageDataUrl: null, offsetY: 0 }), enabled: true };
			changed = true;
		}

		// 3) 看板默认名随语言（未自定义时）
		if (!this.settings.boardTitle || this.settings.boardTitle === '灵感收集') {
			this.settings.boardTitle = getLang() === 'en' ? 'Inspirations' : '灵感收集';
			changed = true;
		}

		// 4) 任务文件隐藏档位：仅接受 off / tree / all，旧值或脏数据回退为不隐藏
		const hideMode = this.settings.taskFileHideMode as string;
		if (hideMode !== 'off' && hideMode !== 'tree' && hideMode !== 'all') {
			this.settings.taskFileHideMode = 'off';
			changed = true;
		}

		if (changed) void this.saveSettings();
	}

	/** 恢复首页默认布局（显隐 / 顺序 / 比例全部回到默认） */
	async resetHomeLayout(): Promise<void> {
		this.settings.homeModules = DEFAULT_HOME_MODULES.map((m) => ({ ...m }));
		this.settings.homeLayoutVersion = HOME_LAYOUT_VERSION;
		await this.saveSettings();
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
		// 记录我们自己写入后的 mtime，避免外部监听把本次保存误判为「外部修改」
		this.ownSaveAt = Date.now();
		this.updateDataMtime();
	}

	/** data.json 文件的绝对路径（仅桌面端可得；移动端/无法定位时返回 null） */
	private dataJsonAbsPath(): string | null {
		try {
			const req = (window as unknown as { require?: NodeRequire }).require;
			if (!req) return null;
			const path = req('path') as typeof import('path');
			const adapter = this.app.vault.adapter as { getBasePath?: () => string };
			const base = adapter.getBasePath?.();
			if (!base) return null;
			return path.join(base, this.app.vault.configDir, 'plugins', this.manifest.id, 'data.json');
		} catch {
			return null;
		}
	}

	private settingsFsMtime(): number {
		try {
			const req = (window as unknown as { require?: NodeRequire }).require;
			if (!req) return 0;
			const fs = req('fs') as typeof import('fs');
			const p = this.dataJsonAbsPath();
			if (!p || !fs.existsSync(p)) return 0;
			return fs.statSync(p).mtimeMs;
		} catch {
			return 0;
		}
	}

	/** 我们自己最近一次 saveData 的时间戳（用于区分「外部改动」与「自身保存」） */
	private ownSaveAt = 0;
	/** 上次感知到的 data.json mtime（初始加载/自身保存/外部 reload 后更新） */
	private dataMtime = 0;
	private externalWatchStarted = false;

	private updateDataMtime(): void {
		this.dataMtime = this.settingsFsMtime();
	}

	/**
	 * 监听 data.json 的外部修改（脚本/自动化/LiveSync 等在 Obsidian 外写入）。
	 * Obsidian 不提供配置目录文件的变更事件，故在桌面端用 mtime 轮询 + 窗口聚焦即检；
	 * 一旦发现外部更新且不是我们自己刚保存的，就重新加载设置并刷新 UI，避免后续
	 * saveSettings 用内存旧值静默覆盖外部改动。
	 */
	private watchExternalSettings(): void {
		if (this.externalWatchStarted) return;
		this.externalWatchStarted = true;
		this.updateDataMtime();
		const check = (): void => {
			// 窗口不可见时的轮询没有意义：数据不会显示，聚焦时还有一次 check 兜底
			if (document.hidden) return;
			const mtime = this.settingsFsMtime();
			if (!mtime || mtime === this.dataMtime) return;
			// 跳过自身保存（saveSettings 已更新 ownSaveAt）
			if (this.ownSaveAt && mtime >= this.ownSaveAt - 1500) {
				this.dataMtime = mtime;
				return;
			}
			this.dataMtime = mtime;
			void this.reloadFromExternalChange();
		};
		this.registerInterval(window.setInterval(check, 3000));
		this.registerDomEvent(window, 'focus', check);
	}

	/** 检测到 data.json 外部变更：静默重载设置并刷新已打开的界面 */
	private async reloadFromExternalChange(): Promise<void> {
		try {
			await this.loadSettings();
			this.refreshHome();
			this.refreshNav();
			this.settingTab?.display();
		} catch (e) {
			console.error('[Dashboard] reload external settings failed', e);
		}
	}

	/**
	 * Switch Obsidian's own light/dark appearance.
	 *
	 * `vault.setConfig('theme', ...)` is an internal (undocumented) API — it is the
	 * only way to drive the global appearance from a plugin, so it is called
	 * defensively and the body classes are updated as a fallback in case the
	 * internal call is missing or renamed in a future Obsidian release.
	 */
	setObsidianTheme(mode: 'light' | 'dark'): void {
		try {
			const vault = this.app.vault as unknown as { setConfig?: (key: string, value: unknown) => void };
			// 'moonstone' = light, 'obsidian' = dark (Obsidian's internal naming).
			vault.setConfig?.('theme', mode === 'light' ? 'moonstone' : 'obsidian');
		} catch (err) {
			console.error('[Dashboard] failed to set Obsidian theme', err);
		}
		// Reflect immediately regardless of the internal API's behaviour.
		document.body.classList.toggle('theme-light', mode === 'light');
		document.body.classList.toggle('theme-dark', mode === 'dark');
		this.app.workspace.trigger('css-change');
	}

	/** Current effective Obsidian appearance. */
	currentObsidianTheme(): 'light' | 'dark' {
		return document.body.classList.contains('theme-light') ? 'light' : 'dark';
	}

	/** Refresh the header theme toggle (icon + tooltip) in every open dashboard view. */
	refreshThemeButtons(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
			const view = leaf.view;
			if (view instanceof DashboardView) view.refreshThemeButton();
		}
	}

	/** Push the current custom-title setting into any open dashboard view. */
	refreshDashboardTitle(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
			const view = leaf.view;
			if (view instanceof DashboardView) view.refreshTitle();
		}
	}

	/** 设置页修改首页模块显隐/排序后，立即重建所有已打开的仪表盘首页 */
	refreshHome(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
			const view = leaf.view;
			if (view instanceof DashboardView) view.rebuildHome();
		}
	}

	/** 语言切换后重建所有已打开的仪表盘视图（全部文案重渲染，无需重载） */
	refreshLanguage(): void {
		void (async () => {
			this.app.workspace.detachLeavesOfType(VIEW_TYPE);
			await this.activateView();
		})();
	}

	/** 设置页修改看板开关/名称/阶段配置后，立即刷新所有已打开视图的导航与看板页（无需重启） */
	refreshNav(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
			const view = leaf.view;
			if (view instanceof DashboardView) view.refreshNav();
		}
	}

	/** 设置页切换「完成后不消失」等开关后，立即刷新所有已打开首页的 TODO 与本周待办卡片（无需切页） */
	refreshTodoHome(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
			const view = leaf.view;
			if (view instanceof DashboardView) {
				view.refreshTodo();
				view.refreshWeekly();
			}
		}
	}

	/** 设置页开关顶部横幅后，立即重建所有已打开仪表盘视图的横幅显隐 */
	refreshBanner(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
			const view = leaf.view;
			if (view instanceof DashboardView) view.refreshBanner();
		}
	}

	/** 设置页切换 Vault Pulse 统计条开关后，立即在所有已打开的仪表盘上生效 */
	refreshPulse(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
			const view = leaf.view;
			if (view instanceof DashboardView) view.refreshPulse();
		}
	}

	/** 锚点功能初始化：注册文件树右键 + 文件变更监听 */
	private setupAnchors(): void {
		// 文件树右键：仅对 Markdown 增加「设为锚点 / 取消锚点」
		this.registerEvent(this.app.workspace.on('file-menu', (menu, file) => {
			if (!(file instanceof TFile) || file.extension !== 'md') return;
			const list = this.settings.anchors ??= [];
			const idx = list.indexOf(file.path);
			menu.addItem((item) => item
				.setTitle(idx >= 0 ? t('anchor.unpin') : t('anchor.pin'))
				.setIcon(idx >= 0 ? 'link-off' : 'pin')
				.onClick(() => {
					this.settings.anchors = idx >= 0
						? list.filter((_, i) => i !== idx)
						: [...list, file.path];
					void this.saveSettings();
						this.refreshAnchors();
						}));
		}));

		// 锚点文件被删除 → 自动从列表移除
		this.registerEvent(this.app.vault.on('delete', (file) => {
			if (!(file instanceof TFile) || file.extension !== 'md') return;
			const { anchors } = this.settings;
			if (anchors?.includes(file.path)) {
				this.settings.anchors = anchors.filter((p) => p !== file.path);
				void this.saveSettings();
				this.refreshAnchors();
			}
		}));

		// 锚点文件被重命名 → 更新路径（保留顺序）
		this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
			if (!(file instanceof TFile) || file.extension !== 'md') return;
			const { anchors } = this.settings;
			if (anchors?.includes(oldPath)) {
				this.settings.anchors = anchors.map((p) => p === oldPath ? file.path : p);
				void this.saveSettings();
				this.refreshAnchors();
			}
		}));
	}

	/** 刷新所有已打开仪表盘视图的锚点卡（右键/改名/删除后即时同步） */
	refreshAnchors(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
			const view = leaf.view;
			if (view instanceof DashboardView) view.refreshAnchors();
		}
	}

	/* ============================================================
	   任务文件隐藏
	   ------------------------------------------------------------
	   「仅隐藏文件树」只给任务文件节点打标记类；「完全隐藏」额外写入 Obsidian
	   内置的「排除的文件」（app.json → userIgnoreFilters）：搜索、双链建议、
	   关系图、快速切换都找不到。作用范围仅限项目任务与 TODO 任务文件，
	   项目文件夹里的其他笔记照常显示。
	   文件树隐藏是界面级实现（Obsidian 没有公开 API 可以从文件树中移除任意
	   节点；界面结构大改时可能失效，已做错误隔离，不影响插件通过 Vault API
	   正常读取任务）。
	   ============================================================ */

	private setupTaskFileHiding(): void {
		// 隐藏建议源（快速切换 / 双链）：Obsidian 对「排除的文件」只做降权、仍会列出，
		// 因此需要在建议结果层面过滤；两处都是内部结构，失败不影响其余功能。
		this.installSuggestionHiding();
		// 布局就绪后再应用（文件树此时才存在）
		this.app.workspace.onLayoutReady(() => {
			this.installSuggestionHiding();
			this.applyTaskFileHide();
			this.bindTaskFileObserver();
		});
		const resync = (): void => this.scheduleTaskFileHide(true);
		this.registerEvent(this.app.vault.on('create', resync));
		this.registerEvent(this.app.vault.on('rename', resync));
		this.registerEvent(this.app.vault.on('delete', resync));
		// 初次打开时任务文件的 frontmatter 缓存可能尚未就绪，索引完成后补一次
		this.registerEvent(this.app.metadataCache.on('resolved', resync));
		// 文件树被整体重建（侧栏开关 / 布局变化）后重新打标记；展开折叠与会话内新增
		// 节点由 MutationObserver 覆盖。file-open 只会改变高亮、不会重建节点，故不再监听。
		this.registerEvent(this.app.workspace.on('layout-change', () => this.scheduleTaskFileHide(false)));
	}

	/** 路径是否为当前隐藏的任务文件（仅 all 档生效，供建议源过滤） */
	private isTaskPathHidden(path: string): boolean {
		if (this.settings.taskFileHideMode !== 'all') return false;
		if (this.hiddenTodoRoots.some((root) => path === root || path.startsWith(root + '/'))) return true;
		return this.hiddenTaskPaths.has(path);
	}

	/** 过滤建议结果：移除指向隐藏任务文件的条目（file / alias / block 等都带 file.path） */
	private filterHiddenSuggestions(res: unknown): unknown {
		if (!Array.isArray(res)) return res;
		return res.filter((s) => {
			if (!s || typeof s !== 'object') return true;
			const file = (s as { file?: { path?: unknown } }).file;
			if (file && typeof file.path === 'string' && this.isTaskPathHidden(file.path)) return false;
			const p = (s as { path?: unknown }).path;
			if (typeof p === 'string' && this.isTaskPathHidden(p)) return false;
			return true;
		});
	}

	/** 包装某个对象上的 getSuggestions（实例或原型）：结果过滤掉隐藏路径；可重复调用（先还原再包装） */
	private wrapSuggestionSource(target: object): void {
		const rec = target as Record<string, unknown>;
		const orig = rec.getSuggestions;
		if (typeof orig !== 'function') return;
		const hadOwn = Object.prototype.hasOwnProperty.call(rec, 'getSuggestions');
		const filter = (r: unknown): unknown => this.filterHiddenSuggestions(r);
		rec.getSuggestions = function (this: unknown, ...args: unknown[]) {
			const out = (orig as (...a: unknown[]) => unknown).apply(this, args);
			if (out && typeof (out as Promise<unknown>).then === 'function') {
				return (out as Promise<unknown>).then(filter);
			}
			return filter(out);
		};
		this.suggestionPatches.push({ target: rec, hadOwn, orig });
	}

	/** 给「快速切换」模态框与编辑器双链建议挂上过滤（均为 Obsidian 内部结构，全部 try/catch 隔离） */
	private installSuggestionHiding(): void {
		this.restoreSuggestionPatches();
		try {
			const internal = (this.app as unknown as {
				internalPlugins?: { getPluginById?: (id: string) => unknown };
			}).internalPlugins;
			const switcher = internal?.getPluginById?.('switcher') as
				| { instance?: { QuickSwitcherModal?: { prototype?: object } } }
				| undefined;
			const proto = switcher?.instance?.QuickSwitcherModal?.prototype;
			if (proto) this.wrapSuggestionSource(proto);

			const editorSuggest = (this.app.workspace as unknown as {
				editorSuggest?: { suggests?: unknown[] };
			}).editorSuggest;
			if (Array.isArray(editorSuggest?.suggests)) {
				for (const s of editorSuggest.suggests) if (s && typeof s === 'object') this.wrapSuggestionSource(s);
			}
		} catch (e) {
			console.error('[Dashboard] failed to install suggestion filters', e);
		}
	}

	/** 还原所有被包装的 getSuggestions（插件停用时调用） */
	private restoreSuggestionPatches(): void {
		for (const p of this.suggestionPatches) {
			if (p.hadOwn) p.target.getSuggestions = p.orig;
			else delete p.target.getSuggestions;
		}
		this.suggestionPatches = [];
	}

	/** 设置页切换「隐藏任务文件」后立即生效 */
	applyTaskFileHide(): void {
		this.syncTaskFileSearchFilters();
		this.bindTaskFileObserver();
		this.refreshTaskFileDomHiding();
	}

	/** 是否为插件管理的任务文件：TODO 文件夹内的 md，或项目文件夹内带任务 frontmatter
	 *  （顶层「状态」）的 md。project-*.md 是项目配置，项目文件夹里的其他笔记也不算任务文件。 */
	private isTaskFilePath(path: string): boolean {
		if (!path.endsWith('.md')) return false;
		for (const candidate of todoTaskFolderCandidates(this.settings.projectsFolder, this.settings.todoTaskFolder)) {
			const folder = candidate ? this.app.vault.getAbstractFileByPath(candidate) : null;
			if (folder instanceof TFolder && path.startsWith(folder.path + '/')) return true;
		}

		const rootPath = this.settings.projectsFolder || '';
		const rootFolder = rootPath ? this.app.vault.getAbstractFileByPath(rootPath) : null;
		const projectRoot = rootFolder instanceof TFolder ? rootFolder.path : '';
		if (!projectRoot || !path.startsWith(projectRoot + '/')) return false;
		const name = path.split('/').pop() ?? '';
		if (name.startsWith('project-')) return false;
		const file = this.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) return false;
		const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
		return !!fm && Object.prototype.hasOwnProperty.call(fm, '状态');
	}

	/** 同步状态：两档都隐藏任务文件；仅 all 档额外写入「排除的文件」
	 *  （逐个任务文件路径 + TODO 文件夹），让搜索 / 双链 / 快速切换也找不到。
	 *  项目文件夹本身与其他笔记不再隐藏。 */
	private syncTaskFileSearchFilters(): void {
		const mode = this.settings.taskFileHideMode || 'off';
		this.hiddenTaskPaths.clear();
		this.hiddenTodoRoots = [];
		let desired: string[] = [];

		if (mode !== 'off') {
			// TODO 文件夹（其下都视为任务文件，可整夹隐藏）
			for (const candidate of todoTaskFolderCandidates(this.settings.projectsFolder, this.settings.todoTaskFolder)) {
				const folder = candidate ? this.app.vault.getAbstractFileByPath(candidate) : null;
				if (folder instanceof TFolder && !this.hiddenTodoRoots.includes(folder.path)) {
					this.hiddenTodoRoots.push(folder.path);
				}
			}

			// 项目文件夹内只收集真正的任务文件；其他笔记保持可见
			const rootPath = this.settings.projectsFolder || '';
			const rootFolder = rootPath ? this.app.vault.getAbstractFileByPath(rootPath) : null;
			const projectRoot = rootFolder instanceof TFolder ? rootFolder.path : '';
			if (projectRoot) {
				for (const file of this.app.vault.getMarkdownFiles()) {
					if (!file.path.startsWith(projectRoot + '/')) continue;
					if (!this.isTaskFilePath(file.path)) continue;
					this.hiddenTaskPaths.add(file.path);
				}
			}

			if (mode === 'all') {
				desired = Array.from(this.hiddenTaskPaths);
				for (const root of this.hiddenTodoRoots) desired.push(root + '/');
			}
		}

		const prevTracked = Array.isArray(this.settings.taskFileHideFilters) ? this.settings.taskFileHideFilters : [];
		const ok = this.writeTaskFileSearchFilters(desired, prevTracked);
		if (mode === 'all' && !ok && !this.taskFileApiWarned) {
			this.taskFileApiWarned = true;
			new Notice(t('settings.taskFileHideApiUnavailable'));
		}
		if (ok) {
			const changed = prevTracked.length !== desired.length || prevTracked.some((p, i) => p !== desired[i]);
			if (changed) {
				this.settings.taskFileHideFilters = desired;
				void this.saveSettings();
			}
		}
	}

	/**
	 * 把 desired 写入「排除的文件」，并移出 tracked（上次由本插件写入的路径）。
	 * 使用与主题切换相同的内部配置接口（Obsidian 未提供公开 API），全部 try/catch 包裹。
	 */
	private writeTaskFileSearchFilters(desired: string[], tracked: string[]): boolean {
		const vault = this.app.vault as unknown as {
			getConfig?: (key: string) => unknown;
			setConfig?: (key: string, value: unknown) => void;
		};
		if (typeof vault.getConfig !== 'function' || typeof vault.setConfig !== 'function') return false;
		try {
			const current = vault.getConfig('userIgnoreFilters');
			const arr: string[] = Array.isArray(current)
				? current.filter((p): p is string => typeof p === 'string')
				: [];
			const trackedSet = new Set(Array.isArray(tracked) ? tracked : []);
			const next = arr.filter((p) => !trackedSet.has(p));
			for (const p of desired) if (!next.includes(p)) next.push(p);
			const changed = next.length !== arr.length || next.some((p, i) => p !== arr[i]);
			if (changed) vault.setConfig('userIgnoreFilters', next);
			return true;
		} catch (e) {
			console.error('[Dashboard] failed to update excluded files', e);
			return false;
		}
	}

	/** 清除文件树上的隐藏标记（不触碰 Obsidian 自身的节点） */
	private clearTaskFileDomMarks(): void {
		const doc = this.app.workspace.containerEl.ownerDocument;
		doc.querySelectorAll('.ad-hide-task-file').forEach((el) => el.classList.remove('ad-hide-task-file'));
	}

	/** 给文件树中命中的任务文件（及 TODO 文件夹）打标记类（off 档仅清理） */
	private refreshTaskFileDomHiding(): void {
		// 只清理自己打过标记的文件树节点，避免每次都对整个文档做 querySelectorAll
		const explorer = this.app.workspace.containerEl.querySelector<HTMLElement>('.nav-files-container');
		if (!explorer) return;
		explorer.querySelectorAll('.ad-hide-task-file').forEach((el) => el.classList.remove('ad-hide-task-file'));
		if (this.settings.taskFileHideMode === 'off' || (!this.hiddenTaskPaths.size && this.hiddenTodoRoots.length === 0)) return;
		explorer.querySelectorAll<HTMLElement>('.nav-file-title[data-path], .nav-folder-title[data-path]').forEach((title) => {
			const path = title.getAttribute('data-path');
			if (!path) return;
			const isTodoFolder = this.hiddenTodoRoots.includes(path);
			if (!isTodoFolder && !this.hiddenTaskPaths.has(path)) return;
			title.classList.add('ad-hide-task-file');
			title.closest('.tree-item')?.classList.add('ad-hide-task-file');
			title.closest('.nav-file')?.classList.add('ad-hide-task-file');
			// TODO 文件夹节点：连同 .nav-folder 一起隐藏，否则标题隐藏后子项仍会露出
			if (isTodoFolder) title.closest('.nav-folder')?.classList.add('ad-hide-task-file');
		});
	}

	/** 监听文件树容器的增删（展开/折叠目录时补打标记） */
	private bindTaskFileObserver(): void {
		if (this.settings.taskFileHideMode === 'off') {
			this.taskFileObserver?.disconnect();
			this.taskFileObserver = null;
			this.taskFileObservedRoot = null;
			return;
		}
		const root = this.app.workspace.containerEl.querySelector<HTMLElement>('.nav-files-container');
		if (!root) return;
		if (this.taskFileObserver && this.taskFileObservedRoot === root) return;
		this.taskFileObserver?.disconnect();
		// 只有「新增了带 data-path 的文件/文件夹标题」才需要补标记；文件树里其它
		// childList 变化（徽标、拖拽占位、装饰节点等）直接忽略，避免每次全树重扫。
		this.taskFileObserver = new MutationObserver((records) => {
			for (const rec of records) {
				for (const node of Array.from(rec.addedNodes)) {
					if (node.nodeType !== 1 /* ELEMENT_NODE；避免跨窗口引用全局 Node */) continue;
					const el = node as HTMLElement;
					if (
						el.matches('.nav-file-title[data-path], .nav-folder-title[data-path]') ||
						el.querySelector('.nav-file-title[data-path], .nav-folder-title[data-path]')
					) {
						this.scheduleTaskFileHide(false);
						return;
					}
				}
			}
		});
		this.taskFileObserver.observe(root, { childList: true, subtree: true });
		this.taskFileObservedRoot = root;
	}

	private scheduleTaskFileHide(includeSearch = true): void {
		if (this.taskFileApplyTimer !== null) window.clearTimeout(this.taskFileApplyTimer);
		this.taskFileApplyTimer = window.setTimeout(() => {
			this.taskFileApplyTimer = null;
			this.bindTaskFileObserver();
			if (includeSearch) this.syncTaskFileSearchFilters();
			this.refreshTaskFileDomHiding();
		}, 120);
	}

	private async activateView(): Promise<void> {
		const existing = this.app.workspace.getLeavesOfType(VIEW_TYPE);
		if (existing.length > 0 && existing[0]) {
			void this.app.workspace.revealLeaf(existing[0]);
			return;
		}
		const leaf = this.app.workspace.getLeaf('tab');
		if (!leaf) return;
		await leaf.setViewState({ type: VIEW_TYPE, active: true });
		void this.app.workspace.revealLeaf(leaf);
	}
}
