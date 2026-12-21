// 〔2026-12-10 · card R6.7〕English copy for MCP App cards, the launcher menu
// and the built-in server badge (specs/mcp R24–R30, R31, R35). Keys mirror
// segments/mcpApps-zh.ts; the parity test keeps the two bundles aligned.
const mcpAppsEn = {
  'app.chat.mcpApps.loading': 'Loading…',
  'app.chat.mcpApps.failed': 'Failed to load the app UI',
  'app.chat.mcpApps.retry': 'Retry',
  'app.chat.mcpApps.close': 'Close',
  'app.chat.mcpApps.callLog': 'Call log',
  'app.chat.mcpApps.confirmTool': 'The app wants to call a tool',
  'app.chat.mcpApps.confirmLink': 'The app wants to open a link',
  'app.chat.mcpApps.confirmMessage': 'The app wants to draft a message',
  'app.chat.mcpApps.confirmArgs': 'Arguments',
  'app.chat.mcpApps.allow': 'Allow',
  'app.chat.mcpApps.deny': 'Deny',
  'app.chat.mcpApps.originsNotice': 'This app loads content from the following origins:',
  'app.chat.mcpApps.toolsMenu': 'Tools',
  'app.chat.mcpApps.excelAppName': 'Excel Splitter',
  'app.chat.mcpApps.qrsyncAppName': 'Offline Transfer',
  'app.chat.mcpApps.emailAppName': 'Email Center',
  'app.chat.mcpApps.learningAppName': 'Learning Progress',
  'app.chat.mcpApps.emptyCallLog': 'No calls while open',
  'app.chat.mcpApps.builtinBadge': 'Built-in',
  'app.chat.mcpApps.builtinDeleteHint': 'Built-in servers cannot be deleted',
} as const

export default mcpAppsEn
