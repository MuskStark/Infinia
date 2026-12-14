// Page-title strings (the F0.7 skeleton placeholders and error pages) —
// Chinese bundle; locales/zh.ts merges this into the default export. Keys
// mirror pages-en.ts exactly; keys.test covers the parity. Kept in a segment
// so the main bundles stay under the 500-line rule.
const pagesZh = {
  'page.home.title': '首页',
  'page.session.title': '会话 {{id}}',
  'page.workflows.title': '工作流',
  'page.workflow.title': '工作流 {{id}}',
  'page.schedules.title': '定时任务',
  'page.extensions.title': '扩展',
  'page.store.title': '商店',
  // R31：商店属第二档——路由只渲染这一条空态提示。
  'page.store.hint': '插件商店即将推出。',
  // R105（卡 U13）：空态之下的「已安装」入口，通向扩展总览页。
  'page.store.installed': '已安装',
  'page.settings.title': '设置 · {{section}}',
  'page.about.title': '关于',
  'page.notFound.title': '页面不存在',
  'page.notFound.hint': '没有匹配这个地址的路由。',
  'page.error.title': '页面出错了',
  'page.error.hint': '这个页面暂时无法显示。',
  // R124（卡 U21，按用户确认的效果图修订）工具页：页头、左栏清单与运行区文案。
  'page.tools.title': '工具',
  'page.tools.search': '搜索工具',
  'page.tools.manage': '管理 MCP',
  'page.tools.list': '可用工具 · {{n}}',
  'page.tools.builtin': '内置',
  'page.tools.builtinTools': '内置 · {{n}} 个工具',
  'page.tools.placeholder': '从左侧选择一个工具',
  'page.tools.noMatch': '没有匹配的工具',
  'page.tools.empty': '暂无可用的工具',
  // R124 ③〔2026-12-12 修订 · 卡 R9.7〕：列不出工具的服务器不再拖住清单，改为清单下的一行说明。
  'page.tools.unlisted': '有 {{n}} 台服务器的工具未能列出',
} as const

export default pagesZh
