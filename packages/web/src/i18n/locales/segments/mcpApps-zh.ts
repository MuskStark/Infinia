// 〔2026-12-10 · card R6.7〕MCP App 卡片、启动入口与内置服务器徽标的中文文案
// （specs/mcp R24–R30、R31、R35；specs/excel R23a）。仅本前缀的键可追加：
// app.chat.mcpApps.*
const mcpAppsZh = {
  'app.chat.mcpApps.loading': '正在加载…',
  'app.chat.mcpApps.failed': '界面加载失败',
  'app.chat.mcpApps.retry': '重试',
  'app.chat.mcpApps.close': '关闭',
  'app.chat.mcpApps.callLog': '调用记录',
  'app.chat.mcpApps.confirmTool': '应用请求调用工具',
  'app.chat.mcpApps.confirmLink': '应用请求打开链接',
  'app.chat.mcpApps.confirmMessage': '应用请求填入输入框',
  'app.chat.mcpApps.confirmArgs': '参数',
  'app.chat.mcpApps.allow': '允许',
  'app.chat.mcpApps.deny': '拒绝',
  'app.chat.mcpApps.originsNotice': '此界面将从下列来源加载内容：',
  'app.chat.mcpApps.toolsMenu': '工具',
  'app.chat.mcpApps.excelAppName': 'Excel 拆分',
  'app.chat.mcpApps.qrsyncAppName': '离线传输',
  'app.chat.mcpApps.emailAppName': '邮件中心',
  'app.chat.mcpApps.learningAppName': '学习进度',
  'app.chat.mcpApps.emptyCallLog': '本次打开期间没有调用',
  'app.chat.mcpApps.builtinBadge': '内置',
  'app.chat.mcpApps.builtinDeleteHint': '内置服务器不可删除',
} as const

export default mcpAppsZh
