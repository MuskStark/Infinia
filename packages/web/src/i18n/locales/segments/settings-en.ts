// English resources for the settings pages (F4.8–F4.11 + R28): the chat
// behaviour group (default model / default sandbox), general, notifications,
// shortcuts, data & usage, logs, updates and about. Keys must
// mirror settings-zh.ts; keys.test covers the parity. Merged into en.ts.
const settingsEn = {
  'app.settings.placeholder.title': 'Nothing here yet',
  'app.settings.placeholder.hint':
    'Settings fill in step by step; this version ships the appearance page.',
  'app.settings.placeholder.notProvided': 'This feature is not available yet.',
  // Moved from en.ts (card U5, the 500-line rule): the shell title, group
  // captions, section copy (the pages' content region aria-label, R101 —
  // pages render no in-page heading), placeholders, and the memory /
  // permissions / webSearch page groups.
  'app.settings.title': 'Settings',
  // Card U1 (specs/web/SPEC.md R71/R72): the window shell and nav follow the
  // real Cherry settings window — untitled head group, Tools/Runtime/
  // Efficiency/Other captions; nav copy uses the Cherry wording (nav.* keys,
  // in the settings segment), while the section.* keys keep the copy for the
  // pages' content region aria-label (R101 — pages render no in-page heading).
  'app.settings.group.tools': 'Tools',
  'app.settings.section.providers': 'Model providers',
  'app.settings.section.mcp': 'MCP',
  'app.settings.section.skills': 'Skills',
  'app.settings.section.general': 'General',
  'app.settings.section.appearance': 'Appearance',
  'app.settings.section.notifications': 'Notifications',
  'app.settings.section.shortcuts': 'Shortcuts',
  'app.settings.section.dataUsage': 'Data',
  'app.settings.section.updates': 'Updates',
  'app.settings.section.about': 'About',

  'app.settings.memory.heading': 'Memory',
  'app.settings.memory.autoExtract': 'Automatically save useful facts from conversations',
  'app.settings.memory.autoExtractHint':
    'When on, useful facts are extracted in the background after completed turns and saved to the chosen scope.',
  'app.settings.memory.scope': 'Scope',
  'app.settings.memory.scopeHint': "Extracted facts go to the current project's memory, or to the global store shared by all projects.",
  'app.settings.memory.scope.project': 'This project',
  'app.settings.memory.scope.global': 'All projects',
  'app.settings.memory.saveFailed': 'Saving failed. Please try again.',

  'app.settings.permissions.sandbox.heading': 'Default sandbox',
  'app.settings.permissions.sandbox.hint': 'The sandbox level new sessions start with; change it on the Default model page.',
  'app.settings.permissions.sandbox.current': 'Current default: {{level}}',
  'app.settings.permissions.sandbox.level': 'Level',
  'app.settings.permissions.sandbox.behavior': 'What it allows',
  'app.settings.permissions.sandbox.desc.read-only': 'Reads workspace content only; writes and commands are denied, reads outside the workspace and network requests need approval.',
  'app.settings.permissions.sandbox.desc.workspace-write': 'Reads and writes workspace content; running commands, writing outside the workspace and network requests need approval.',
  'app.settings.permissions.sandbox.desc.full-access': 'Everything runs without asking for approval.',
  'app.settings.permissions.rules.heading': 'Permission rules',
  'app.settings.permissions.rules.file': 'Rules file',
  'app.settings.permissions.rules.hint': 'This version has no API to list rules yet; rules live in this file inside the workspace.',
  'app.settings.permissions.rules.allowAlways': 'Choosing “Always allow” in a session approval appends an allow rule to this file; it takes effect for the session immediately.',
  'app.settings.permissions.copy': 'Copy path',
  'app.settings.permissions.open': 'Open folder',
  'app.settings.permissions.copied': 'Copied',
  'app.settings.permissions.openFailed': 'Opening the folder failed.',
  'app.settings.permissions.hooks.heading': 'Hooks',
  'app.settings.permissions.hooks.file': 'Configuration file',
  'app.settings.permissions.hooks.hint': 'Hook definitions live in hooks.json inside the data directory, loaded once at startup; a missing file means no hooks.',


  'app.settings.section.logs': 'Logs',

  // Card U1 (specs/web/SPEC.md R71–R73): the settings window shell — Back,
  // the Cherry nav copy for the grouped sidebar, the search field and the
  // honest placeholder line.
  'app.settings.back': 'Back',
  'app.settings.group.runtime': 'Runtime',
  'app.settings.group.efficiency': 'Efficiency',
  'app.settings.group.other': 'Other',
  'app.settings.nav.profile': 'Account',
  'app.settings.nav.providers': 'Model Services',
  'app.settings.nav.agentService': 'Agent services',
  'app.settings.nav.localModels': 'Local Models',
  'app.settings.nav.apiGateway': 'Unified Gateway',
  'app.settings.nav.builtinTools': 'Built-in Tools',
  'app.settings.nav.permissions': 'Permissions',
  'app.settings.nav.webSearch': 'Web Search',
  'app.settings.nav.voice': 'Voice',
  'app.settings.nav.archive': 'Archive',
  'app.settings.nav.usage': 'Usage',
  'app.settings.nav.chat': 'Chat',
  'app.settings.nav.channels': 'Channels',
  'app.settings.nav.deviceConnections': 'Device Connections',
  'app.settings.nav.quickAssistant': 'Quick Assistant',
  'app.settings.nav.anticipateHelper': 'Selection Assistant',
  'app.settings.section.usage': 'Usage',
  'app.settings.search.placeholder': 'Search settings',
  'app.settings.search.noResults': 'No matching settings',

  // R28 · Chat behaviour group (default model / default sandbox)
  'app.settings.chat.defaultModel.heading': 'Default model',
  'app.settings.chat.defaultModel.label': 'Default model',
  'app.settings.chat.defaultModel.hint': 'New sessions use this model when they have no pinned one.',
  'app.settings.chat.defaultModel.unset': 'Not set',
  'app.settings.chat.defaultModel.emptyHint': 'No models are available yet — add a provider and sync its models first.',
  'app.settings.chat.defaultModel.openProviders': 'Go to model providers',
  'app.settings.chat.defaultSandbox.heading': 'Default sandbox',
  'app.settings.chat.defaultSandbox.label': 'Default sandbox',
  'app.settings.chat.defaultSandbox.hint': 'The sandbox level new sessions start with.',
  'app.settings.chat.saveFailed': 'Saving failed. Please try again.',

  // Card U6 (specs/web/SPEC.md R86): the general page follows Cherry Studio's
  // GeneralSettings 1:1 (en-us locale as the source). Keys must mirror
  // settings-zh.ts; keys.test covers the parity.
  'app.settings.general.saveFailed': 'Saving failed — the change applies on this device only.',

  // Card U11 (specs/web/SPEC.md R86 附加卡): the old F4.8 general rows come
  // back on the page-tail Infinia card — copy restored verbatim from the old
  // F4.8 keys (launch / workspace; sendKey lives on the appearance page).
  'app.settings.general.launch': 'At launch',
  'app.settings.general.launchHint': 'Where the app opens.',
  'app.settings.general.launch.reopen': 'Reopen last sessions',
  'app.settings.general.launch.home': 'Show the new-session page',
  'app.settings.general.workspace': 'Default workspace',
  'app.settings.general.workspaceHint': 'Directory new sessions bind to.',
  'app.settings.general.workspace.unset': 'Not set',
  'app.settings.general.workspace.change': 'Change',
  'app.settings.general.workspace.saved': 'Default workspace directory saved.',
  'app.settings.general.workspace.desktopOnly': 'Changing the directory needs the desktop app; the browser can only view it.',

  // Card U11 (specs/web/SPEC.md R87 附加卡): the old F4.8 notification
  // toggles come back on the page-tail Infinia card — old copy verbatim.
  'app.settings.notifications.approval': 'Approval waiting',
  'app.settings.notifications.approvalHint': 'Notify when a command waits for your approval.',
  'app.settings.notifications.runFailed': 'Run failed',
  'app.settings.notifications.runFailedHint': 'Notify when a background task or workflow run fails.',
  'app.settings.notifications.saveFailed': 'Saving failed — the change applies on this device only.',

  // Card U11: the title of the extra card carrying the settings Cherry's
  // pages have no row for (brand name, same copy in every locale).
  'app.settings.infinia.cardTitle': 'Infinia',

  // Language card
  'app.settings.general.languageCard': 'Language',
  'app.settings.general.interfaceLanguage': 'Interface language',

  // Startup and tray card (rendered, not wired)
  'app.settings.general.sections.startup': 'Startup and tray',
  'app.settings.general.launch.onboot': 'Start Automatically on Boot',
  'app.settings.general.tray.show': 'Show Tray Icon',
  'app.settings.general.launch.totray': 'Minimize to Tray on Launch',
  'app.settings.general.tray.onclose': 'Minimize to Tray on Close',

  // Network connection card (rendered, not wired)
  'app.settings.general.sections.network': 'Network connection',
  'app.settings.general.proxy.mode': 'Proxy Mode',
  'app.settings.general.proxy.mode.system': 'System Proxy',
  'app.settings.general.proxy.mode.custom': 'Custom Proxy',
  'app.settings.general.proxy.mode.none': 'No Proxy',
  'app.settings.general.proxy.test': 'Test Connection',
  'app.settings.general.fetch.allowPrivateNetwork': 'Allow fetching local network addresses',
  'app.settings.general.fetch.allowPrivateNetworkTip':
    'Lets web fetch tools reach localhost and private network addresses. Turn this off if you do not want models to read services on your own machine or LAN.',

  // Runtime and performance card (rendered, not wired)
  'app.settings.general.sections.runtime': 'Runtime and performance',
  'app.settings.general.hardwareAcceleration': 'Disable Hardware Acceleration',
  'app.settings.general.power.preventSleep': 'Keep the system awake while tasks are running',

  // Context management card (rendered, not wired)
  'app.settings.general.sections.context': 'Context Management',
  'app.settings.general.context.scopeTip': 'Applies only to assistant conversations in Infinia. Assistants can override these settings individually.',
  'app.settings.general.context.maxMessages': 'Recent messages kept',
  'app.settings.general.context.maxMessagesTip':
    'Send only the most recent messages; earlier ones are excluded from context. Leave empty for no limit. Assistants can override this',
  'app.settings.general.context.maxMessagesUnlimited': 'Unlimited',
  'app.settings.general.context.enabled': 'Enable context management',
  'app.settings.general.context.enabledTip':
    'Manage conversation context automatically: offload oversized tool outputs and compress history near the window limit. When off, nothing is managed and over-window requests fail',
  'app.settings.general.context.truncateThreshold': 'Tool-output truncation threshold (chars)',
  'app.settings.general.context.truncateThresholdTip':
    'Tool outputs beyond this many characters are offloaded to a file and truncated; the model can read them back on demand. Assistants can override this',
  'app.settings.general.context.compressEnabled': 'Auto compress',
  'app.settings.general.context.compressEnabledTip':
    'Summarize older turns automatically when nearing the context window. Assistants can override this',
  'app.settings.general.context.compressThreshold': 'Compression trigger threshold',
  'app.settings.general.context.compressThresholdTip':
    'Compress once the conversation passes this percentage of the available input context (the model context window minus the reserved output). Assistants can override this',
  'app.settings.general.context.compressModel': 'Compression model',
  'app.settings.general.context.compressModelFollow': 'Follow current model',

  // Model call retry card (rendered, not wired)
  'app.settings.general.sections.retry': 'Model call retry',
  'app.settings.general.retry.description': 'Retry chat, embedding, and rerank calls; chat can fall back to other models',
  'app.settings.general.retry.enabled': 'Enable retry',
  'app.settings.general.retry.tooltip':
    'Retryable errors retry the current model up to the configured limit. If it still fails, or the error is not retryable, fallback models are tried once each in order. With multiple API keys for the same model, 401/429 errors switch to the next key first. Retries and fallbacks only apply before content starts streaming.',
  'app.settings.general.retry.maxAttempts': 'Max retry attempts',
  'app.settings.general.retry.backoff': 'Exponential backoff',
  'app.settings.general.retry.fallbackModels': 'Fallback models',
  'app.settings.general.retry.fallbackModelsTip': 'Models tried in order when the primary model fails',
  'app.settings.general.retry.fallbackModelsEmpty': 'Select a model',

  // Agent behavior card (rendered, not wired)
  'app.settings.general.sections.agent': 'Agent behavior',
  'app.settings.general.agent.language': 'Reply language',
  'app.settings.general.agent.languageTip':
    'Pinned reply language for agents. By default, agents respond in this language, but the Agent System Prompt, Workspace Instructions, or Agent Persona (SOUL.md) can still override it. A per-agent override wins; per-agent No constraint opts out even when a global language is set.',
  'app.settings.general.agent.languageFollow': 'Follow conversation language',
  'app.settings.general.agent.languageCombo': 'Reply language preset',
  'app.settings.general.agent.languageCustom': 'Custom reply language',
  'app.settings.general.agent.languagePlaceholder': 'Type a language, e.g. English',
  'app.settings.general.agent.commitAttribution': 'Commit attribution',
  'app.settings.general.agent.commitAttributionTip':
    'Let agents add Claude Code attribution to the git commits and pull requests they create. Turn off to hide it.',

  // Developer options card (rendered, not wired)
  'app.settings.general.sections.developer': 'Developer options',
  'app.settings.general.developer.mode': 'Enable Developer Mode',
  'app.settings.general.developer.tip':
    'After enabling developer mode, you can use the trace feature to view the data flow during model invocation. Changes take effect after restarting the application.',

  // Card U6 (specs/web/SPEC.md R87): the notifications page follows Cherry
  // Studio's NotificationSettings 1:1; every row renders, none is wired.
  'app.settings.notifications.center': 'Notification center',
  'app.settings.notifications.center.system': 'System',
  'app.settings.notifications.center.usage': 'Usage',
  'app.settings.notifications.center.official': 'Official',
  'app.settings.notifications.completionSound': 'Completion sound',

  // Usage card (rendered, not wired)
  'app.settings.notifications.usage': 'Usage',
  'app.settings.notifications.dailyBudget': 'Daily token budget',
  'app.settings.notifications.dailyBudgetHint': 'Set a token budget for the local calendar day. Leave empty to turn off budget alerts.',
  'app.settings.notifications.dailyThreshold': 'Alert at (%)',

  // System popups card (rendered, not wired)
  'app.settings.notifications.popups': 'System popups',
  'app.settings.notifications.systemPopups': 'System popups',
  'app.settings.notifications.assistant': 'Conversation Completion Notifications',
  'app.settings.notifications.tip':
    'Controls system popups while the app is in the background. Notification center categories are configured separately.',
  'app.settings.notifications.backup': 'Backup Message',
  'app.settings.notifications.knowledge': 'KnowledgeBase Message',
  'app.settings.notifications.usagePopups': 'Usage popups',
  'app.settings.notifications.update': 'App Update',
  'app.settings.notifications.miniApp': 'Mini App Notifications (all apps)',

  'app.shortcuts.action.palette': 'Command palette',
  'app.shortcuts.action.search': 'Focus search',
  'app.shortcuts.action.newSession': 'New session',
  'app.shortcuts.action.settings': 'Open settings',
  'app.shortcuts.conflictSummary': 'Conflicts with "{{other}}" — the new binding for "{{action}}" was not saved.',
  'app.shortcuts.saved': 'Shortcut saved.',
  'app.shortcuts.saveFailed': 'Saving failed — the change applies on this device only.',

  // Card U7 (specs/web/SPEC.md R91): the Cherry shortcuts page — toolbar,
  // number-shortcut card, and the shortcut table chrome.
  'app.shortcuts.search.placeholder': 'Search shortcuts...',
  'app.shortcuts.search.label': 'Search',
  'app.shortcuts.categories.all': 'All',
  'app.shortcuts.categories.general': 'General',
  'app.shortcuts.categories.chat': 'Messages',
  'app.shortcuts.categories.topic': 'Conversations',
  'app.shortcuts.allEnable': 'Enable All',
  'app.shortcuts.allDisable': 'Disable All',
  'app.shortcuts.reset': 'Reset',
  'app.shortcuts.resetConfirm': 'Are you sure you want to reset all shortcuts?',
  'app.shortcuts.resetToDefault': 'Reset to Default',
  'app.shortcuts.pressShortcut': 'Press Shortcut',
  'app.shortcuts.empty': 'No shortcuts are available in this group',
  'app.shortcuts.bindFirst': 'Bind a shortcut first to change its enabled state',
  'app.shortcuts.conflictWith': 'Already used by "{{name}}"',
  // Card U12 (specs/web/SPEC.md R104): no 切换标签页 option or copy once
  // the tab model is gone.
  'app.shortcuts.number.title': 'Number shortcuts',
  'app.shortcuts.number.description': 'Use {{conversations}} to switch conversations.',
  'app.shortcuts.number.conversations': 'Select conversation',
  'app.shortcuts.number.off': 'Off',
  'app.shortcuts.row.exitFullscreen': 'Exit Fullscreen',
  'app.shortcuts.row.searchMessage': 'Search Message',
  'app.shortcuts.row.print': 'Print',
  'app.shortcuts.row.showApp': 'Show/Hide App',
  'app.shortcuts.row.zoomIn': 'Zoom In',
  'app.shortcuts.row.zoomOut': 'Zoom Out',
  'app.shortcuts.row.zoomReset': 'Reset Zoom',
  'app.shortcuts.row.openWorkspace': 'Open workspace in default app',
  'app.shortcuts.row.focusInput': 'Focus Input',
  'app.shortcuts.row.clearContext': 'Clear Context',
  'app.shortcuts.row.copyLastMessage': 'Copy Last Message',
  'app.shortcuts.row.quoteMessage': 'Quote',
  'app.shortcuts.row.editLastUserMessage': 'Edit Last User Message',
  'app.shortcuts.row.searchInChat': 'Search Message in Current Chat',
  'app.shortcuts.row.selectModel': 'Select Model',
  'app.shortcuts.row.clearMessages': 'Clear Messages',
  'app.shortcuts.row.newConversation': 'New Conversation',
  'app.shortcuts.row.renameConversation': 'Rename Conversation',
  'app.shortcuts.row.toggleRightSidebar': 'Toggle Right Sidebar',
  'app.shortcuts.row.deleteListItem': 'Permanently delete current list item',
  'app.shortcuts.row.nextAssistant': 'Next Assistant',
  'app.shortcuts.row.prevAssistant': 'Previous Assistant',
  'app.shortcuts.row.nextTopic': 'Next Topic',
  'app.shortcuts.row.prevTopic': 'Previous Topic',

  // Card U7 (specs/web/SPEC.md R92): the Cherry data page — submenu and the
  // data-directory panel rows.

  // Card U7 (specs/web/SPEC.md R93): the Cherry usage page — overview,
  // metric cards, heatmap, the wired aggregate tables and the local-agent card.
  'app.settings.usage.overview': 'Overview',
  'app.settings.usage.summary': '{{window}} / {{tokens}} tokens / {{requests}} requests',
  'app.settings.usage.window.30d': 'Last 30 days',
  'app.settings.usage.window.90d': 'Last 90 days',
  'app.settings.usage.window.365d': 'Last year',
  'app.settings.usage.cards.totalCost': 'Total cost',
  'app.settings.usage.cards.costDisclosure':
    'Totals may include local cost estimates; provider invoices are authoritative.',
  'app.settings.usage.cards.totalRequests': 'Requests',
  'app.settings.usage.cards.totalTokens': 'Total tokens',
  'app.settings.usage.cards.cacheHitRate': 'Cache hit rate',
  'app.settings.usage.cards.cacheStartsWithNewRequests': 'Starts with new requests',
  'app.settings.usage.cards.none': 'N/A',
  'app.settings.usage.cards.activeDays': 'Active days',
  'app.settings.usage.cards.streak': 'Longest streak: {{days}} days',
  'app.settings.usage.cards.peakDay': 'Peak day',
  'app.settings.usage.cards.topModel': 'Top model',
  'app.settings.usage.cards.dailyAverage': 'Daily average',
  'app.settings.usage.empty.title': 'No usage yet',
  'app.settings.usage.empty.description': 'Usage appears after supported AI requests create usage records.',
  'app.settings.usage.heatmap.title': 'Daily activity',
  'app.settings.usage.metric.tokens': 'Tokens',
  'app.settings.usage.metric.cost': 'Cost',
  'app.settings.usage.tooltip.tokens': '{{value}} tokens',
  'app.settings.usage.tooltip.requests': '{{count}} requests',
  'app.settings.usage.analysis': 'Analysis',
  'app.settings.usage.explore.groupBy': 'Group by',
  'app.settings.usage.explore.metric': 'Metric',
  'app.settings.usage.explore.top': 'Top',
  'app.settings.usage.explore.chart': 'Chart',
  'app.settings.usage.explore.granularity': 'Granularity',
  'app.settings.usage.groupBy.model': 'Model',
  'app.settings.usage.groupBy.provider': 'Provider',
  'app.settings.usage.metric.requests': 'Requests',
  'app.settings.usage.chart.bar': 'Bar',
  'app.settings.usage.chart.line': 'Line',
  'app.settings.usage.chart.pie': 'Pie',
  'app.settings.usage.rollup.daily': 'Daily',
  'app.settings.usage.rollup.weekly': 'Weekly',
  'app.settings.usage.rollup.monthly': 'Monthly',
  'app.settings.usage.rollup.total': 'Total',
  'app.settings.usage.noBreakdown': 'No breakdown data',
  'app.settings.usage.noBreakdownDescription': 'Try a broader window or a different provider.',
  'app.settings.usage.entries': 'Requests',
  'app.settings.usage.noEntries': 'No entries',
  'app.settings.usage.noEntriesDescription': 'Try a broader window or a different provider.',
  'app.settings.usage.table.byDay': 'By day',
  'app.settings.usage.table.byModel': 'By model',
  'app.settings.usage.table.date': 'Date',
  'app.settings.usage.table.model': 'Model',
  'app.settings.usage.table.input': 'Input',
  'app.settings.usage.table.output': 'Output',
  'app.settings.usage.table.turns': 'Turns',
  'app.settings.usage.local.title': 'Local Agent observations',
  'app.settings.usage.local.turns': 'Reported turns',
  'app.settings.usage.local.sessionCost': 'Native session cost',
  'app.settings.usage.local.turnHint':
    'Agent-reported turn summaries are separate from provider requests above and are not added to their totals.',
  'app.settings.usage.local.empty': 'No usage yet',
  'app.settings.usage.breakdownDescription': 'See how usage moves over time per model or provider; click a legend entry to hide or show a series.',
  'app.settings.usage.local.unnamed': 'Untitled session',
  'app.settings.usage.loadFailed': 'Loading usage failed.',

  // Card U7 (specs/web/SPEC.md R94): the Cherry archive page and the wired
  // archived-sessions list.

  'app.updates.title': 'Updates',
  'app.updates.state.idle': 'Updates have not been checked yet.',
  'app.updates.state.checking': 'Checking for updates…',
  'app.updates.state.available': 'Version {{version}} is available — this build cannot update itself automatically. Please download and install the new version manually.',
  'app.updates.state.availablePreview': 'Developer preview {{version}} is available — this build cannot update itself automatically. Please download and install the new version manually.',
  'app.updates.state.ready': 'Version {{version}} is available.',
  'app.updates.state.readyPreview': 'Developer preview {{version}} is available.',
  'app.updates.state.failed': 'Checking or downloading the update failed.',
  'app.updates.check': 'Check for updates',
  'app.updates.checkFailed': 'Checking for updates failed.',
  'app.updates.download': 'Download the new version',
  'app.updates.downloadFailed': 'The download page could not be opened.',
  'app.updates.install': 'Download and restart to install',
  'app.updates.installFailed': 'Install was not accepted (there may be no pending update).',

  'app.about.version': 'Version {{version}}',
  'app.about.versionPreview': 'Version {{version}} (Developer Preview)',
  'app.about.license': 'License',
  'app.about.licenseText':
    'Infinia is open source under the GNU Affero General Public License v3 (AGPL-3.0): you may use, modify and redistribute it freely; when you offer it as a network service you must provide the corresponding complete source code.',
  'app.about.licenseLink': 'View the full license',
  'app.about.upstream': 'Upstream notices',
  'app.about.upstream.show': 'View notices',
  'app.about.upstream.dialogTitle': 'Upstream notices',
  'app.about.upstream.line1': 'This project as a whole is distributed under the GNU AGPL-3.0 (see LICENSE).',
  'app.about.upstream.line2':
    'The UI component library vendor/cherry-ui comes from Cherry Studio\'s packages/ui under the MIT license, unmodified except for the scripts section of its package.json, which was rewritten to run under Yarn.',
  'app.about.upstream.line3':
    'Application code ported from its src/renderer is AGPL-3.0: each file keeps its license header, is marked Modified by Infinia, and is listed in third_party/port-manifest.json.',
  'app.about.upstream.line4': 'The referenced architecture project (Apache-2.0) was consulted for design ideas only — no code was copied.',
  'app.about.upstream.line5':
    'The third-party dependency list lives in THIRD-PARTY-NOTICES.md (generated from yarn.lock by scripts/third-party-inventory.mjs).',
  'app.about.thirdParty': 'Third-party components',
  'app.about.thirdParty.show': 'View license list',
  'app.about.thirdParty.dialogTitle': 'Third-party license list',
  'app.about.thirdParty.loading': 'Loading the third-party license list…',
  'app.about.thirdParty.loadFailed': 'Could not load the third-party license list.',
  'app.about.thirdPartyText': 'The third-party components this app depends on, with their licenses.',

  'app.logs.filter': 'Log level filter',
  'app.logs.filter.all': 'All',
  'app.logs.filter.warn': 'Warnings',
  'app.logs.filter.error': 'Errors',
  'app.logs.file': 'Log file',
  'app.logs.count': '{{total}} lines',
  'app.logs.truncated': 'showing the last {{shown}}',
  'app.logs.moreAvailable': 'more not loaded',
  'app.logs.follow': 'Follow tail',
  'app.logs.copy': 'Copy',
  'app.logs.copied': 'Log copied.',
  'app.logs.copyFailed': 'Copying failed.',
  'app.logs.reveal': 'Open folder',
  'app.logs.loading': 'Reading the log…',
  'app.logs.loadFailed': 'Reading the log failed.',
  'app.logs.empty': 'No log entries match the filter.',
} as const

export default settingsEn
