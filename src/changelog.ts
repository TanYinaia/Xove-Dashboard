/**
 * 版本变更记录：用于「更新日志弹窗」（UpdateLogModal）。
 * 维护规则：每次发版在此处追加一条 { 版本号: 该版新增/修复摘要 }，zh/en 双语。
 * CHANGELOG_ORDER 保证展示顺序；跨多版本更新时会按顺序列出 (lastSeen, 当前] 之间的全部条目。
 */
export interface ChangelogEntry {
	zh: string;
	en: string;
}

export const CHANGELOG: Record<string, ChangelogEntry> = {
	'0.4.6': {
		zh: '## 任务与 TODO\n新增独立 TODO：不归属任何项目，点卡片右上角「＋」就能记一条，只填内容、日期与紧急程度；TODO 在数据模型上用 kind 与项目任务彻底分离，不参与项目状态、父任务与自动开工\nTODO 卡片支持 3D 翻面：点「查看所有 TODO」翻到背面，一眼看完所有待办；背面只列独立 TODO，不再混入项目任务\n紧急程度一眼可辨：背面列表用 3px 紧急度色条 + 形状图标（▲ 高 / ● 中 / ▽ 低 / — 未设）区分四档，不只靠颜色；正面点紧急度胶囊仍可下拉直接切换\nTODO 详情更聚焦：只保留名称、优先级、任务时间和备注，去掉状态与开始/截止日期\n父子任务按层级排列：子任务紧跟父任务并缩进显示，鼠标悬停能看到它属于哪个父任务\n待办自动开工：项目任务日期到了就自动从「待办」转为「进行中」，今日已打卡或标记「今日不做」的不受影响\n## 项目与视图\n列表视图支持状态多选筛选：待办 / 进行中 / 已阻塞 / 已完成可任意组合勾选，并记住上次的选择\n可整体关闭项目功能：关闭后隐藏「全部项目」「新建项目」等入口与主页项目卡片，任务卡片只保留 TODO，已有项目数据不受影响\n## 文件与统计\n项目文件夹可整体隐藏：两档都隐藏 projects 文件夹（含各级子文件夹）与 TODO 文件夹，文件夹节点和里面的笔记（任务与非任务）一起消失；「仅隐藏文件树」在搜索与双链中仍能找到，「完全隐藏」再按文件夹前缀把整个文件夹排除出搜索、双链建议、关系图与快速切换\n修复隐藏此前不生效：文件树懒渲染导致标记打不上，改为按路径生成样式规则，展开目录、重建文件树或切换侧栏后立即生效\n笔记统计可排除任务笔记：开启后统计不再把插件生成的任务笔记算进去\n## 倒计时与性能\n倒计时新增按周重复：选好每周的目标星期与时刻，过点自动滚到下周同一天\n噪点背景改为打开仪表盘时一次性绘制，不再常驻占用 CPU，长期挂着更省电',
		en: '## Tasks & TODO\nStandalone TODOs: not tied to any project — click "+" on the TODO card and fill in just content, date and urgency; TODOs are separated from project tasks at the data level by an explicit kind, staying out of project statuses, parent tasks and auto-start\nTODO card now flips in 3D: click "View all TODOs" to see every todo on the back — the back lists standalone TODOs only and never mixes in project tasks\nPriority at a glance: the back list uses a 3px urgency bar plus shape icons (▲ high / ● medium / ▽ low / — unset) for all four levels, so urgency never relies on color alone; the urgency chip on the front still opens the four-level dropdown\nFocused TODO details: only name, priority, task time and notes remain — status and start/due dates are gone\nParent/child tasks are grouped: children sit right under their parent with indentation, and hovering shows which parent they belong to\nDue to-dos start automatically: a project task whose task date has arrived turns into "in progress", while tasks checked in today or marked skip-today are left alone\n## Projects & Views\nList view status filter is multi-select: pick any combination of to-do / in progress / blocked / done, and your choice is remembered\nProjects can be turned off entirely: hides the All Projects / New Project entries and the home project cards, task cards then show only TODOs, and existing project data is untouched\n## Files & Stats\nProject folders can be hidden as a whole: both levels hide the projects folder (root and every subfolder) plus the TODO folder, so the folder nodes and all notes inside — task or not — disappear; "file explorer only" keeps them findable in search and links, while "hide completely" excludes the whole folder prefix from search, link suggestions, the graph and the quick switcher\nFixed hiding not taking effect before: the file explorer renders lazily so the old class marking missed nodes; rules are now generated per path and apply right after expanding folders, rebuilding the tree or toggling the sidebar\nNote stats can exclude task notes: task notes created by the plugin no longer count toward your note stats\n## Countdown & Performance\nCountdown repeats weekly too: pick a weekday and time, and it rolls over to the same day next week\nThe noise background is now painted once when the dashboard opens instead of running every frame, so keeping it open no longer burns a CPU core',
	},
	'0.4.1': {
		zh: '样式合规重构：卡片拖拽、甘特插入线、日历、倒计时等处的静态样式从脚本内联迁移到 CSS 类，主题与用户自定义样式覆盖更容易\n发布产物附带构建来源证明（artifact attestation），可在 GitHub 上验证安装包确由本仓库源码构建',
		en: 'Style-compliance refactor: static styles for card dragging, gantt drop-line, calendar and countdown moved from script inline styles to CSS classes, making theme & user-CSS overrides easier\nRelease assets now carry build provenance attestations, so anyone can verify the plugin files were built from this repository',
	},
	'0.4.0': {
		zh: '新增收藏笔记卡片，常用笔记一键收藏，点开即达\n新增最近打开卡片，最近看过的文档快速回去接着写\n项目支持归档，结束后不再出现在首页\n项目阶段数量上限提高，多阶段项目不再挤不下\n倒计时支持按月重复（选 1–31 号，过了自动滚到下月）与按日到点，卡片实时显示今日剩余时间与进度条\n番茄钟显示当天专注总时长，新增统计界面\n全部项目右侧视图（甘特图 / 列表 / 日历 / 看板 / 依赖图 / 文件 / 统计）可按需开关，关闭的版块完全不占用性能\n设置新增顶部统计条（VAULT PULSE）开关\n优化全部项目切换视图动效，过渡更顺滑\n修复看板任务过多时的面板高度问题\n修复外部修改插件配置会被旧值覆盖且无提示的问题（配置文件变更自动同步）\n修复其他已知问题',
		en: 'New Favorite Notes card — pin go-to notes and open them with one click\nNew Recent Files card — jump back to documents you just read\nProjects can now be archived and no longer show on the home page\nHigher stage-count cap for multi-phase projects\nCountdown: repeat by month (pick day 1–31, auto-rolls to the next month) or by day to a set time, with live remaining time and progress on the card\nPomodoro shows today’s focus total, plus a new stats view\nProject views (gantt / list / calendar / board / deps / files / stats) can be toggled off in settings — disabled views cost zero performance\nNew setting to toggle the VAULT PULSE stats bar at the top\nSmoother cross-fade when switching project views\nFixed board panel height when tasks overflow (now scrolls)\nFixed external config edits being silently overwritten (config file changes now sync automatically)\nFixed other known issues',
	},
	'0.3.1': {
		zh: '新增番茄钟卡片（自定义时长 / 完成声音提醒 / 状态栏实时显示）\n优化 TODO 卡片与项目完成状态展示\n新增每日节点回看：在任务详情中点击任意日期节点，即可查看当日备注\n修复灵感看板弹窗输入框高度不可调、项目阶段修改后主页不同步等问题',
		en: 'New Pomodoro card (custom durations, finish sound, live status bar)\nPolished TODO card and project completion display\nNew daily node review: click any day in task details to view its note\nFixed resizable textarea in opportunity modal and phase sync with the home page',
	},
	'0.3.0': {
		zh: '设置菜单分组重构 · 任务详情简洁/详细模式 · 项目日历图标与英文文案优化 · 「完成后不消失」支持本周待办与逾期任务',
		en: 'Settings regrouped · task detail compact/detailed mode · calendar icon & English copy polish · "keep completed" now applies to weekly & overdue tasks',
	},
};

/** 版本号按时间升序排列，用于遍历 (lastSeen, 当前] 之间的更新记录 */
export const CHANGELOG_ORDER: string[] = ['0.3.0', '0.3.1', '0.4.0', '0.4.1', '0.4.6'];