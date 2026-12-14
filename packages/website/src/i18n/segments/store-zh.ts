// store page copy, Chinese source (specs/website R15, R16). Keys are flat
// `store.*`; `store-en.ts` must define exactly the same keys.
export const storeZh = {
  'store.subtitle': '发现社区为 Infinia 打造的插件、技能与 MCP 服务器。',
  'store.search.label': '搜索插件',
  'store.search.placeholder': '搜索插件',

  'store.category.all': '全部',
  'store.category.productivity': '效率',
  'store.category.developer-tools': '开发工具',
  'store.category.writing': '写作',
  'store.category.data': '数据',
  'store.category.media': '媒体',
  'store.category.other': '其他',

  // Chinese has no plural form; the `_one` key exists for English's sake.
  'store.card.downloads': '{{count}} 次下载',
  'store.card.downloads_one': '{{count}} 次下载',
  'store.card.view': '查看',
  // 付费预留（specs/store R26/R27 〔2026-12-13 补 · 付费预留〕）：购买尚未开放
  'store.card.paid': '付费',

  'store.error.retry': '重试',
  'store.empty.title': '没有找到插件',
  'store.empty.description': '换个关键词或分类再试试。',

  'store.detail.updated': '更新于 {{date}}',
  'store.detail.install': '在 Infinia 中安装',
  'store.detail.paidUnavailable': '付费插件 · 暂不可安装',
  'store.detail.paidNotice': '这是一个付费插件，购买功能尚未开放，暂时无法安装。已获得授权的账号可以在 Infinia 应用内直接安装。',
  'store.detail.overview': '概览',
  'store.detail.versions': '版本',
  'store.detail.info': '信息',
  'store.detail.yanked': '已撤回',
  'store.detail.noHomepage': '—',
  'store.detail.homepage': '主页',
  'store.detail.repository': '仓库',
  'store.detail.category': '分类',
  'store.detail.permissions': '所需权限',
  'store.detail.permissionsNone': '无',
  'store.detail.size': '大小',
  'store.detail.sha256': 'SHA-256',
  'store.detail.howToInstall': '如何安装',
  'store.detail.backToStore': '回商店',

  // The steps name the in-app store as it really is (specs/web R130–R132): the
  // left rail's「插件」entry, the search box (it matches the package id), the card.
  'store.install.title': '安装说明',
  'store.install.step1': '打开 Infinia，点击左侧导航栏的「插件」。',
  'store.install.step2': '在商店的搜索框里粘贴包 id，点开这个插件的卡片。',
  'store.install.step3': '核对版本与所需权限，点击「安装」。',
  'store.install.copyId': '复制包 id',
  'store.install.copied': '已复制',

  // The same words the in-app install confirmation uses (specs/web R132).
  'store.permission.exec': '运行本地程序',
  'store.permission.network': '连接网络服务',
} as const
