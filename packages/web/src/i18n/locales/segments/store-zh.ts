// 〔2026-12-12 · 卡 R10.22 / R10.23〕应用内插件商店的中文文案（specs/web R130–R133、
// R136，E248–E251、E254）。仅本前缀的键可追加：app.store.*（含 app.store.error.<错误码>）。
// 已注册进 locales/zh.ts，这里只追加键，不改别的分段。带 _one/_other 后缀的键是
// i18next 的复数形式（中文两种拼法相同，为与英文分段保持键集合一致而都写出）。
const storeZh = {
  // R130 侧栏与首行控件
  'app.store.resourceTypes': '资源类型',
  'app.store.nav.all': '全部',
  'app.store.nav.mcp': 'MCP 服务器',
  'app.store.nav.skill': '技能',
  'app.store.nav.installed': '已安装',
  'app.store.nav.extensions': '扩展',
  'app.store.search.placeholder': '搜索插件',
  'app.store.installLocal': '从文件安装…',
  'app.store.openSettings': '商店设置',
  'app.store.config.loading': '正在读取设置…',

  // R130 分类胶囊（客户端过滤，不进查询串）
  'app.store.category.all': '全部',
  'app.store.category.productivity': '效率',
  'app.store.category.developer-tools': '开发工具',
  'app.store.category.writing': '写作',
  'app.store.category.data': '数据',
  'app.store.category.media': '媒体',
  'app.store.category.other': '其他',

  // R131 目录卡片
  'app.store.card.meta': '{{publisher}} · v{{version}} · {{downloads}} 次下载',
  'app.store.action.install': '安装',
  'app.store.action.update': '更新',
  'app.store.action.installed': '已安装',
  'app.store.action.local': '本地',
  // 付费预留（specs/store R26/R27 〔2026-12-13 补 · 付费预留〕）：购买尚未开放
  'app.store.action.paid': '付费',

  // 错误码文案（E249：绝不显示服务端英文消息）
  'app.store.error.retry': '重试',
  'app.store.error.generic': '操作失败，请稍后重试。',
  'app.store.error.UPSTREAM_STORE_FAILED': '暂时拿不到插件商店的目录，请稍后重试。',
  'app.store.error.STORE_SIGNATURE_INVALID': '插件商店的目录签名校验失败，已拒绝加载。',
  'app.store.error.UNPROCESSABLE_CLOUD_UNCONFIGURED': '还没有连接到插件商店。',
  'app.store.error.PACKAGE_NOT_FOUND': '这个插件在商店里已不存在。',
  'app.store.error.VERSION_NOT_FOUND': '这个版本已被下架。',
  'app.store.error.PACKAGE_INTEGRITY_FAILED': '插件包完整性校验失败，已中止安装。',
  'app.store.error.PACKAGE_INVALID': '插件包无效，无法安装。',
  'app.store.error.PACKAGE_VERSION_CONFLICT': '本机已安装了同一版本。',
  'app.store.error.PACKAGE_DEV_CONFLICT': '与开发中的同名插件冲突，无法安装。',
  'app.store.error.FORBIDDEN_ENTITLEMENT_REQUIRED': '这个插件需要购买授权，当前账号还没有获得。',
  'app.store.error.INVALID_BODY': '请求被拒绝，请重试。',

  // 云未配置的可行动空状态（卡 R10：不能只有一行「重试」）
  'app.store.unavailable.hint': '保存商店设置后就能浏览与安装插件。',
  'app.store.unavailable.openSettings': '打开商店设置',

  // R132 详情对话框
  'app.store.detail.overview': '概览',
  'app.store.detail.permissions': '需要的权限',
  'app.store.detail.contents': '包含',
  'app.store.detail.versions': '版本',
  'app.store.detail.meta': '{{publisher}} · v{{version}} · {{downloads}} 次下载 · 更新于 {{date}}',
  'app.store.detail.tag.mcp': 'MCP',
  'app.store.detail.tag.skill': '技能',
  'app.store.detail.paidNotice': '这是一个付费插件。购买功能尚未开放，暂时无法安装；若你已获得授权，请重新打开安装。',
  'app.store.detail.close': '关闭',
  'app.store.permission.exec': '运行本地程序',
  'app.store.permission.network': '连接网络服务',
  'app.store.permission.required': '必需',
  'app.store.permission.none': '这个插件不需要任何权限。',
  'app.store.contents.servers_one': '{{n}} 个 MCP 服务器',
  'app.store.contents.servers_other': '{{n}} 个 MCP 服务器',
  'app.store.contents.skills_one': '{{n}} 个技能',
  'app.store.contents.skills_other': '{{n}} 个技能',
  'app.store.contents.summary': '包含 {{servers}}与 {{skills}}。',
  // 只有一种时只说那一种（纯技能包不说「0 个 MCP 服务器」）
  'app.store.contents.summaryServers': '包含 {{servers}}。',
  'app.store.contents.summarySkills': '包含 {{skills}}。',

  // R132 两步安装的确认面板
  'app.store.confirm.title': '安装前请确认',
  'app.store.confirm.hint': '安装前请核对下面的权限与将添加的内容。',
  'app.store.confirm.adding': '将添加 {{servers}}与 {{skills}}。',
  'app.store.confirm.addingServers': '将添加 {{servers}}。',
  'app.store.confirm.addingSkills': '将添加 {{skills}}。',
  'app.store.confirm.checking': '正在获取安装信息…',
  'app.store.confirm.localWarning': '这是一个未经商店验证的本地包，请确认你信任它的来源。',
  'app.store.confirm.cancel': '取消',
  'app.store.confirm.install': '确认安装',
  'app.store.confirm.update': '确认更新',
  'app.store.source.store': '来自 Infinia 商店 · 已验证签名',
  'app.store.source.local': '来自本机文件',
  'app.store.toast.installed': '已安装 {{name}}',
  'app.store.toast.uninstalled': '已卸载 {{name}}',

  // R133 已安装视图
  'app.store.installed.servers_one': '{{n}} 个服务器',
  'app.store.installed.servers_other': '{{n}} 个服务器',
  'app.store.installed.skills_one': '{{n}} 个技能',
  'app.store.installed.skills_other': '{{n}} 个技能',
  'app.store.installed.installedAt': '安装于 {{date}}',
  'app.store.installed.source.store': '商店',
  'app.store.installed.source.local': '本地',
  'app.store.installed.update': '更新',
  'app.store.installed.uninstall': '卸载',
  'app.store.installed.empty.title': '还没有安装插件',
  'app.store.installed.empty.hint': '到商店里逛逛，把 MCP 服务器与技能装进来。',
  'app.store.installed.empty.browse': '浏览商店',
  'app.store.uninstall.title': '卸载 {{name}}？',
  'app.store.uninstall.message': '会一并移除它添加的 MCP 服务器与技能。',
  'app.store.uninstall.confirm': '卸载',
  'app.store.uninstall.cancel': '取消',

  // R136 商店设置对话框
  'app.store.config.cancel': '取消',
  'app.store.config.save': '保存',
} as const

export default storeZh
