// Chinese resources for the settings pages (F4.8–F4.11 + R28): the chat
// behaviour group (default model / default sandbox), general, notifications,
// shortcuts, data & usage, logs, updates and about. Kept in a
// segment so the bundles stay under the 500-line rule; merged into zh.ts.
const settingsZh = {
  'app.settings.placeholder.title': '这一部分还没有内容',
  'app.settings.placeholder.hint': '设置页按计划逐步补充，当前版本先提供外观设置。',
  'app.settings.placeholder.notProvided': '此功能尚未提供',
  // Moved from zh.ts (card U5, the 500-line rule): the shell title, group
  // captions, section copy (the pages' content region aria-label, R101 —
  // pages render no in-page heading), placeholders, and the memory /
  // permissions / webSearch page groups.
  'app.settings.title': '设置',
  // Card U1 (specs/web/SPEC.md R71/R72): the window shell and nav follow the
  // real Cherry settings window — untitled head group, 工具/运行/效率/其他
  // captions; nav copy uses the Cherry wording (nav.* keys, in the settings
  // segment), while the section.* keys keep the copy for the pages' content
  // region aria-label (R101 — pages render no in-page heading).
  'app.settings.group.tools': '工具',
  'app.settings.section.providers': '模型提供商',
  'app.settings.section.mcp': 'MCP',
  'app.settings.section.skills': '技能',
  'app.settings.section.general': '通用',
  'app.settings.section.appearance': '外观',
  'app.settings.section.notifications': '通知',
  'app.settings.section.shortcuts': '快捷键',
  'app.settings.section.dataUsage': '数据',
  'app.settings.section.updates': '更新',
  'app.settings.section.about': '关于',

  'app.settings.memory.heading': '记忆',
  'app.settings.memory.autoExtract': '自动从对话中保存有用的事实',
  'app.settings.memory.autoExtractHint': '开启后，回合成功结束会在后台提取值得记住的事实，按所选范围保存。',
  'app.settings.memory.scope': '保存范围',
  'app.settings.memory.scopeHint': '抽取的事实写入当前项目的记忆库，或写入所有项目共享的全局记忆库。',
  'app.settings.memory.scope.project': '本项目',
  'app.settings.memory.scope.global': '所有项目',
  'app.settings.memory.saveFailed': '保存失败，请重试。',

  'app.settings.permissions.sandbox.heading': '默认沙箱',
  'app.settings.permissions.sandbox.hint': '新会话默认使用的沙箱级别，在「默认模型」页修改。',
  'app.settings.permissions.sandbox.current': '当前默认：{{level}}',
  'app.settings.permissions.sandbox.level': '级别',
  'app.settings.permissions.sandbox.behavior': '放行范围',
  'app.settings.permissions.sandbox.desc.read-only': '只能读取工作区内容；写入与执行命令被拒绝，工作区外读取与联网需要审批。',
  'app.settings.permissions.sandbox.desc.workspace-write': '可读写工作区内容；执行命令、工作区外写入与联网需要审批。',
  'app.settings.permissions.sandbox.desc.full-access': '全部操作直接放行，不再逐一请求审批。',
  'app.settings.permissions.rules.heading': '权限规则',
  'app.settings.permissions.rules.file': '规则文件',
  'app.settings.permissions.rules.hint': '本版本还没有读取规则列表的接口；规则保存在工作区的这个文件里。',
  'app.settings.permissions.rules.allowAlways': '在会话审批中选择「总是允许」会把一条 allow 规则追加进该文件，并立即对当前会话生效。',
  'app.settings.permissions.copy': '复制路径',
  'app.settings.permissions.open': '打开所在文件夹',
  'app.settings.permissions.copied': '已复制',
  'app.settings.permissions.openFailed': '打开文件夹失败。',
  'app.settings.permissions.hooks.heading': '钩子',
  'app.settings.permissions.hooks.file': '配置文件',
  'app.settings.permissions.hooks.hint': '钩子定义在数据目录的 hooks.json，宿主启动时一次性加载；文件缺失即没有钩子。',


  'app.settings.section.logs': '日志',

  // Card U1 (specs/web/SPEC.md R71–R73): the settings window shell — 返回,
  // the Cherry nav copy for the grouped sidebar, the search field and the
  // honest placeholder line.
  'app.settings.back': '返回',
  'app.settings.group.runtime': '运行',
  'app.settings.group.efficiency': '效率',
  'app.settings.group.other': '其他',
  'app.settings.nav.profile': '个人信息',
  'app.settings.nav.providers': '模型服务',
  'app.settings.nav.agentService': '智能体服务',
  'app.settings.nav.localModels': '本地模型',
  'app.settings.nav.apiGateway': '统一网关',
  'app.settings.nav.builtinTools': '内置工具',
  'app.settings.nav.permissions': '权限',
  'app.settings.nav.webSearch': '网络搜索',
  'app.settings.nav.voice': '语音',
  'app.settings.nav.archive': '归档',
  'app.settings.nav.usage': '用量',
  'app.settings.nav.chat': '对话',
  'app.settings.nav.channels': '渠道',
  'app.settings.nav.deviceConnections': '设备互联',
  'app.settings.nav.quickAssistant': '快捷助手',
  'app.settings.nav.anticipateHelper': '划词助手',
  'app.settings.section.usage': '用量',
  'app.settings.search.placeholder': '搜索设置',
  'app.settings.search.noResults': '没有匹配的设置',

  // R28 · 对话行为组（默认模型 / 默认沙箱）
  'app.settings.chat.defaultModel.heading': '默认模型',
  'app.settings.chat.defaultModel.label': '默认模型',
  'app.settings.chat.defaultModel.hint': '新会话未钉住模型时使用此默认模型。',
  'app.settings.chat.defaultModel.unset': '未设置',
  'app.settings.chat.defaultModel.emptyHint': '还没有可用模型——请先添加提供商并同步模型。',
  'app.settings.chat.defaultModel.openProviders': '前往模型提供商',
  'app.settings.chat.defaultSandbox.heading': '默认沙箱',
  'app.settings.chat.defaultSandbox.label': '默认沙箱',
  'app.settings.chat.defaultSandbox.hint': '新会话默认使用的沙箱级别。',
  'app.settings.chat.saveFailed': '保存失败，请重试。',

  // Card U6 (specs/web/SPEC.md R86): the general page follows Cherry Studio's
  // GeneralSettings 1:1 (zh-cn locale as the source). Only the interface
  // language row is wired (appearance.language + changeAppLanguage); every
  // other row renders upstream's default and is disabled.
  'app.settings.general.saveFailed': '保存失败，已仅在本机生效。',

  // Card U11 (specs/web/SPEC.md R86 附加卡): the old F4.8 general rows come
  // back on the page-tail Infinia card — copy restored verbatim from the old
  // F4.8 keys (launch / workspace; sendKey lives on the appearance page).
  'app.settings.general.launch': '启动时',
  'app.settings.general.launchHint': '应用打开时进入的位置。',
  'app.settings.general.launch.reopen': '打开上次关闭的会话',
  'app.settings.general.launch.home': '显示新会话页',
  'app.settings.general.workspace': '默认工作区',
  'app.settings.general.workspaceHint': '新会话默认绑定的目录。',
  'app.settings.general.workspace.unset': '未设置',
  'app.settings.general.workspace.change': '更改',
  'app.settings.general.workspace.saved': '已保存默认工作区目录。',
  'app.settings.general.workspace.desktopOnly': '更改目录需要桌面应用；浏览器中仅能查看。',

  // Card U11 (specs/web/SPEC.md R87 附加卡): the old F4.8 notification
  // toggles come back on the page-tail Infinia card — old copy verbatim.
  'app.settings.notifications.approval': '审批等待',
  'app.settings.notifications.approvalHint': '命令等待你批准时提醒。',
  'app.settings.notifications.runFailed': '运行失败',
  'app.settings.notifications.runFailedHint': '后台任务或工作流运行失败时提醒。',
  'app.settings.notifications.saveFailed': '保存失败，已仅在本机生效。',

  // Card U11: the title of the extra card carrying the settings Cherry's
  // pages have no row for (brand name, same copy in every locale).
  'app.settings.infinia.cardTitle': 'Infinia',

  // 语言卡
  'app.settings.general.languageCard': '语言',
  'app.settings.general.interfaceLanguage': '界面语言',

  // 启动与托盘卡（渲染，未接线）
  'app.settings.general.sections.startup': '启动与托盘',
  'app.settings.general.launch.onboot': '开机自动启动',
  'app.settings.general.tray.show': '显示托盘图标',
  'app.settings.general.launch.totray': '启动时最小化到托盘',
  'app.settings.general.tray.onclose': '关闭时最小化到托盘',

  // 网络连接卡（渲染，未接线）
  'app.settings.general.sections.network': '网络连接',
  'app.settings.general.proxy.mode': '代理模式',
  'app.settings.general.proxy.mode.system': '系统代理',
  'app.settings.general.proxy.mode.custom': '自定义代理',
  'app.settings.general.proxy.mode.none': '不使用代理',
  'app.settings.general.proxy.test': '测试连接',
  'app.settings.general.fetch.allowPrivateNetwork': '允许访问本地网络地址',
  'app.settings.general.fetch.allowPrivateNetworkTip':
    '允许网页抓取工具访问 localhost 和内网地址。如果不希望模型读取本机或局域网上的服务，请关闭。',

  // 运行与性能卡（渲染，未接线）
  'app.settings.general.sections.runtime': '运行与性能',
  'app.settings.general.hardwareAcceleration': '禁用硬件加速',
  'app.settings.general.power.preventSleep': '运行任务时保持系统唤醒',

  // 上下文管理卡（渲染，未接线）
  'app.settings.general.sections.context': '上下文管理',
  'app.settings.general.context.scopeTip': '仅适用于 Infinia 内的助手对话；助手可在自身设置中单独覆盖。',
  'app.settings.general.context.maxMessages': '保留最近消息数',
  'app.settings.general.context.maxMessagesTip': '仅发送最近若干条消息，更早的消息不进入上下文；留空表示不限制。助手可单独覆盖',
  'app.settings.general.context.maxMessagesUnlimited': '不限制',
  'app.settings.general.context.enabled': '启用上下文管理',
  'app.settings.general.context.enabledTip':
    '自动管理对话上下文：转存超长工具输出，并在接近窗口上限时压缩历史。关闭后不做处理，超出模型窗口的请求将失败',
  'app.settings.general.context.truncateThreshold': '工具输出截断阈值(字符)',
  'app.settings.general.context.truncateThresholdTip': '超过该字符数的工具输出会被转存为文件并截断，模型可按需读回。助手可单独覆盖',
  'app.settings.general.context.compressEnabled': '自动压缩',
  'app.settings.general.context.compressEnabledTip': '接近上下文窗口上限时自动摘要较早的对话。助手可单独覆盖',
  'app.settings.general.context.compressThreshold': '压缩触发阈值',
  'app.settings.general.context.compressThresholdTip':
    '对话超过可用输入上下文（模型上下文窗口减去预留输出）的该百分比时触发压缩。助手可单独覆盖',
  'app.settings.general.context.compressModel': '压缩模型',
  'app.settings.general.context.compressModelFollow': '跟随当前模型',

  // 模型调用重试卡（渲染，未接线）
  'app.settings.general.sections.retry': '模型调用重试',
  'app.settings.general.retry.description': '重试聊天、嵌入和重排调用；聊天失败时可回退到其他模型',
  'app.settings.general.retry.enabled': '启用重试',
  'app.settings.general.retry.tooltip':
    '遇到可重试错误时，会先按设置次数重试当前模型；仍然失败或错误不可重试时，再按顺序各尝试一次回退模型。同一模型配置了多个 API Key 时，401/429 会优先切换到下一个 Key。重试与回退仅在模型开始输出内容前生效。',
  'app.settings.general.retry.maxAttempts': '最大重试次数',
  'app.settings.general.retry.backoff': '指数退避',
  'app.settings.general.retry.fallbackModels': '回退模型',
  'app.settings.general.retry.fallbackModelsTip': '主模型失败时按顺序尝试的模型',
  'app.settings.general.retry.fallbackModelsEmpty': '请选择模型',

  // 智能体行为卡（渲染，未接线）
  'app.settings.general.sections.agent': '智能体行为',
  'app.settings.general.agent.language': '回复语言',
  'app.settings.general.agent.languageTip':
    '为智能体固定回复语言。默认情况下智能体将使用该语言回复，但智能体系统提示词、工作区指令或智能体人设（SOUL.md）仍可覆盖它。单个智能体的覆盖设置优先；即使设置了全局语言，单个智能体的“不限制”也会取消语言约束。',
  'app.settings.general.agent.languageFollow': '跟随会话语言',
  'app.settings.general.agent.languageCombo': '回复语言预设',
  'app.settings.general.agent.languageCustom': '自定义回复语言',
  'app.settings.general.agent.languagePlaceholder': '输入一种语言，例如 English',
  'app.settings.general.agent.commitAttribution': '提交署名',
  'app.settings.general.agent.commitAttributionTip': '允许智能体在它创建的 git 提交和 PR 中署名 Claude Code。关闭后将不再署名。',

  // 开发者选项卡（渲染，未接线）
  'app.settings.general.sections.developer': '开发者选项',
  'app.settings.general.developer.mode': '启用开发者模式',
  'app.settings.general.developer.tip':
    '启用开发者模式后，将可以使用调用链功能查看模型调用过程的数据流。更改将在重启应用后生效。',

  // Card U6 (specs/web/SPEC.md R87): the notifications page follows Cherry
  // Studio's NotificationSettings 1:1; every row renders, none is wired.
  'app.settings.notifications.center': '通知中心',
  'app.settings.notifications.center.system': '系统',
  'app.settings.notifications.center.usage': '用量',
  'app.settings.notifications.center.official': '官方',
  'app.settings.notifications.completionSound': '完成提示音',

  // 用量卡（渲染，未接线）
  'app.settings.notifications.usage': '用量',
  'app.settings.notifications.dailyBudget': '每日 token 预算',
  'app.settings.notifications.dailyBudgetHint': '按本地自然日设置 token 预算。留空即可关闭预算提醒。',
  'app.settings.notifications.dailyThreshold': '提醒阈值（%）',

  // 系统弹窗卡（渲染，未接线）
  'app.settings.notifications.popups': '系统弹窗',
  'app.settings.notifications.systemPopups': '系统弹窗',
  'app.settings.notifications.assistant': '对话完成通知',
  'app.settings.notifications.tip': '控制应用在后台时的系统弹窗。通知中心的分类开关单独设置。',
  'app.settings.notifications.backup': '备份',
  'app.settings.notifications.knowledge': '知识库',
  'app.settings.notifications.usagePopups': '用量弹窗',
  'app.settings.notifications.update': '应用更新',
  'app.settings.notifications.miniApp': '小程序通知（所有小程序）',

  'app.shortcuts.action.palette': '命令面板',
  'app.shortcuts.action.search': '聚焦搜索',
  'app.shortcuts.action.newSession': '新建会话',
  'app.shortcuts.action.settings': '打开设置',
  'app.shortcuts.conflictSummary': '与「{{other}}」冲突，未保存「{{action}}」的新按键。',
  'app.shortcuts.saved': '快捷键已保存。',
  'app.shortcuts.saveFailed': '保存失败，已仅在本机生效。',

  // Card U7 (specs/web/SPEC.md R91): the Cherry shortcuts page — toolbar,
  // number-shortcut card, and the shortcut table chrome.
  'app.shortcuts.search.placeholder': '搜索快捷键...',
  'app.shortcuts.search.label': '搜索',
  'app.shortcuts.categories.all': '全部',
  'app.shortcuts.categories.general': '全局与窗口',
  'app.shortcuts.categories.chat': '消息交互',
  'app.shortcuts.categories.topic': '会话与对话',
  'app.shortcuts.allEnable': '全部启用',
  'app.shortcuts.allDisable': '全部禁用',
  'app.shortcuts.reset': '重置',
  'app.shortcuts.resetConfirm': '确定要重置所有快捷键吗？',
  'app.shortcuts.resetToDefault': '重置为默认',
  'app.shortcuts.pressShortcut': '按下快捷键',
  'app.shortcuts.empty': '当前分组下没有可显示的快捷键',
  'app.shortcuts.bindFirst': '请先绑定快捷键，再调整启用状态',
  'app.shortcuts.conflictWith': '已被「{{name}}」使用',
  // 卡 U12（specs/web/SPEC.md R104）：页签模型删除后不再有「切换标签页」
  // 选项与文案。
  'app.shortcuts.number.title': '数字快捷键',
  'app.shortcuts.number.description': '使用 {{conversations}} 切换聊天',
  'app.shortcuts.number.conversations': '选择聊天',
  'app.shortcuts.number.off': '关闭',
  'app.shortcuts.row.exitFullscreen': '退出全屏',
  'app.shortcuts.row.searchMessage': '搜索消息',
  'app.shortcuts.row.print': '打印',
  'app.shortcuts.row.showApp': '显示 / 隐藏应用',
  'app.shortcuts.row.zoomIn': '放大界面',
  'app.shortcuts.row.zoomOut': '缩小界面',
  'app.shortcuts.row.zoomReset': '重置缩放',
  'app.shortcuts.row.openWorkspace': '使用默认应用打开工作区',
  'app.shortcuts.row.focusInput': '聚焦输入框',
  'app.shortcuts.row.clearContext': '清除上下文',
  'app.shortcuts.row.copyLastMessage': '复制上一条消息',
  'app.shortcuts.row.quoteMessage': '引用',
  'app.shortcuts.row.editLastUserMessage': '编辑最后一条用户消息',
  'app.shortcuts.row.searchInChat': '在当前对话中搜索消息',
  'app.shortcuts.row.selectModel': '选择模型',
  'app.shortcuts.row.clearMessages': '清空消息',
  'app.shortcuts.row.newConversation': '新建对话',
  'app.shortcuts.row.renameConversation': '重命名对话',
  'app.shortcuts.row.toggleRightSidebar': '切换右侧边栏',
  'app.shortcuts.row.deleteListItem': '永久删除当前列表项',
  'app.shortcuts.row.nextAssistant': '下一个助手',
  'app.shortcuts.row.prevAssistant': '上一个助手',
  'app.shortcuts.row.nextTopic': '下一个话题',
  'app.shortcuts.row.prevTopic': '上一个话题',

  // Card U7 (specs/web/SPEC.md R92): the Cherry data page — submenu and the
  // 数据目录 panel rows.

  // Card U7 (specs/web/SPEC.md R93): the Cherry usage page — overview,
  // metric cards, heatmap, the wired aggregate tables and the local-agent card.
  'app.settings.usage.overview': '概览',
  'app.settings.usage.summary': '{{window}} / {{tokens}} Token / {{requests}} 个请求',
  'app.settings.usage.window.30d': '最近 30 天',
  'app.settings.usage.window.90d': '最近 90 天',
  'app.settings.usage.window.365d': '最近一年',
  'app.settings.usage.cards.totalCost': '总成本',
  'app.settings.usage.cards.costDisclosure': '总计可能包含本地成本估算；实际费用以服务商账单为准。',
  'app.settings.usage.cards.totalRequests': '请求数',
  'app.settings.usage.cards.totalTokens': '总 Token 数',
  'app.settings.usage.cards.cacheHitRate': '缓存命中率',
  'app.settings.usage.cards.cacheStartsWithNewRequests': '发送新请求后开始统计',
  'app.settings.usage.cards.none': 'N/A',
  'app.settings.usage.cards.activeDays': '活跃天数',
  'app.settings.usage.cards.streak': '最长连续天数：{{days}} 天',
  'app.settings.usage.cards.peakDay': '高峰日',
  'app.settings.usage.cards.topModel': '用量最高模型',
  'app.settings.usage.cards.dailyAverage': '日均',
  'app.settings.usage.empty.title': '暂无用量',
  'app.settings.usage.empty.description': '支持的 AI 请求产生用量记录后，这里会显示数据。',
  'app.settings.usage.heatmap.title': '每日活动',
  'app.settings.usage.metric.tokens': 'Token',
  'app.settings.usage.metric.cost': '成本',
  'app.settings.usage.tooltip.tokens': '{{value}} Token',
  'app.settings.usage.tooltip.requests': '{{count}} 个请求',
  'app.settings.usage.analysis': '分析',
  'app.settings.usage.explore.groupBy': '分组',
  'app.settings.usage.explore.metric': '指标',
  'app.settings.usage.explore.top': 'Top',
  'app.settings.usage.explore.chart': '图表',
  'app.settings.usage.explore.granularity': '粒度',
  'app.settings.usage.groupBy.model': '模型',
  'app.settings.usage.groupBy.provider': '供应商',
  'app.settings.usage.metric.requests': '请求数',
  'app.settings.usage.chart.bar': '柱状图',
  'app.settings.usage.chart.line': '折线图',
  'app.settings.usage.chart.pie': '饼图',
  'app.settings.usage.rollup.daily': '按天',
  'app.settings.usage.rollup.weekly': '按周',
  'app.settings.usage.rollup.monthly': '按月',
  'app.settings.usage.rollup.total': '总计',
  'app.settings.usage.noBreakdown': '暂无用量分布',
  'app.settings.usage.noBreakdownDescription': '尝试扩大时间范围或更换供应商。',
  'app.settings.usage.entries': '请求',
  'app.settings.usage.noEntries': '暂无记录',
  'app.settings.usage.noEntriesDescription': '尝试扩大时间范围或更换供应商。',
  'app.settings.usage.table.byDay': '按天',
  'app.settings.usage.table.byModel': '按模型',
  'app.settings.usage.table.date': '日期',
  'app.settings.usage.table.model': '模型',
  'app.settings.usage.table.input': '输入',
  'app.settings.usage.table.output': '输出',
  'app.settings.usage.table.turns': '回合',
  'app.settings.usage.local.title': '本地智能体观测',
  'app.settings.usage.local.turns': '已报告轮次',
  'app.settings.usage.local.sessionCost': '原生会话费用',
  'app.settings.usage.local.turnHint': '智能体报告的轮次汇总与上方服务商请求分开记录，不计入请求总量。',
  'app.settings.usage.local.empty': '暂无用量',
  'app.settings.usage.breakdownDescription': '按模型或供应商查看用量随时间的变化；图例可点击以隐藏或显示某个系列。',
  'app.settings.usage.local.unnamed': '未命名会话',
  'app.settings.usage.loadFailed': '用量加载失败。',

  // Card U7 (specs/web/SPEC.md R94): the Cherry archive page and the wired
  // archived-sessions list.

  'app.updates.title': '更新',
  // Idle means "not checked": on a host without an update feed nothing can
  // claim the build is the latest, so the line states no more than that.
  'app.updates.state.idle': '尚未检查更新。',
  'app.updates.state.checking': '正在检查更新…',
  'app.updates.state.available': '新版本 {{version}} 已发布——当前构建无法自动更新，请手动下载并安装新版本。',
  'app.updates.state.availablePreview': '开发者预览 {{version}} 已发布——当前构建无法自动更新，请手动下载并安装新版本。',
  'app.updates.state.ready': '新版本 {{version}} 可用。',
  'app.updates.state.readyPreview': '开发者预览 {{version}} 可用。',
  'app.updates.state.failed': '检查或下载更新失败。',
  'app.updates.check': '检查更新',
  'app.updates.checkFailed': '检查更新失败。',
  'app.updates.download': '下载新版本',
  'app.updates.downloadFailed': '无法打开下载页面。',
  'app.updates.install': '下载并重启安装',
  'app.updates.installFailed': '安装未受理（可能没有可用更新）。',

  'app.about.version': '版本 {{version}}',
  'app.about.versionPreview': '版本 {{version}}（开发者预览）',
  'app.about.license': '许可证',
  'app.about.licenseText':
    'Infinia 以 GNU Affero General Public License v3（AGPL-3.0）开源发布：你可以自由使用、修改与分发；通过网络提供服务时，须向用户提供对应的完整源码。',
  'app.about.licenseLink': '查看许可证全文',
  'app.about.upstream': '上游声明',
  'app.about.upstream.show': '查看声明',
  'app.about.upstream.dialogTitle': '上游声明',
  'app.about.upstream.line1': '本项目整体以 GNU AGPL-3.0 发布（见 LICENSE）。',
  'app.about.upstream.line2': '界面组件库 vendor/cherry-ui 来自 Cherry Studio 的 packages/ui，为 MIT 许可，除 package.json 的 scripts 改为 Yarn 外未作修改。',
  'app.about.upstream.line3': '从其 src/renderer 移植的应用代码为 AGPL-3.0：各文件保留许可头并标注 Modified by Infinia，清单见 third_party/port-manifest.json。',
  'app.about.upstream.line4': '参照的架构项目（Apache-2.0）仅借鉴设计思想，未拷贝代码。',
  'app.about.upstream.line5': '第三方依赖清单见 THIRD-PARTY-NOTICES.md（由 scripts/third-party-inventory.mjs 从 yarn.lock 生成）。',
  'app.about.thirdParty': '第三方组件',
  'app.about.thirdParty.show': '查看许可清单',
  'app.about.thirdParty.dialogTitle': '第三方许可清单',
  'app.about.thirdParty.loading': '正在加载第三方许可清单…',
  'app.about.thirdParty.loadFailed': '无法加载第三方许可清单。',
  'app.about.thirdPartyText': '本应用依赖的第三方组件及其许可清单。',

  'app.logs.filter': '日志级别过滤',
  'app.logs.filter.all': '全部',
  'app.logs.filter.warn': '警告',
  'app.logs.filter.error': '错误',
  'app.logs.file': '日志文件',
  'app.logs.count': '{{total}} 行',
  'app.logs.truncated': '只显示最后 {{shown}} 行',
  'app.logs.moreAvailable': '更多未加载',
  'app.logs.follow': '跟随尾部',
  'app.logs.copy': '复制',
  'app.logs.copied': '已复制日志。',
  'app.logs.copyFailed': '复制失败。',
  'app.logs.reveal': '打开所在文件夹',
  'app.logs.loading': '正在读取日志…',
  'app.logs.loadFailed': '日志读取失败。',
  'app.logs.empty': '没有符合条件的日志。',
} as const

export default settingsZh
