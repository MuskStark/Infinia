// 〔2026-12-12 · 卡 R10.24〕应用内账号页与头像悬浮卡的中文文案（specs/web R134–R135，
// E252–E253）。仅本前缀的键可追加：app.account.*（含 app.account.error.<错误码>）。
// 已注册进 locales/zh.ts，这里只追加键，不改别的分段。
// 错误码表：specs/account 接口表的本地宿主路由（ACCOUNT_CONFLICT）与状态机里的
// lastErrorCode（INVALID_GRANT、UNAUTHORIZED 等），外加卡点名的云服务侧错误码；
// 未知的 lastErrorCode 落到 app.account.error.generic。
const accountZh = {
  // 两张卡的标题（R134 / E252）
  'app.account.card.account': '账号',
  'app.account.card.cloud': '云服务',

  // 「账号」卡的三态身份行与动作（R134 / E252）
  'app.account.signedOut.name': '未登录',
  'app.account.signIn': '登录 Infinia 账号',
  'app.account.signInHint': '登录后可以向商店发布插件。本地功能不需要登录。',
  'app.account.authorizing.name': '正在等待授权…',
  'app.account.cancel': '取消',
  'app.account.authorizingHint': '已打开浏览器，请在那里完成登录。',
  'app.account.reopenAuthorize': '重新打开授权页',
  'app.account.signOut': '退出登录',
  'app.account.openAccountCenter': '在浏览器中打开账号中心',
  'app.account.offlineHint': '无法连接账号服务，显示的是上次同步的资料。',

  // 身份行的辅助信息
  'app.account.emailVerified': '已验证',
  'app.account.emailUnverified': '未验证',

  // 悬浮卡与页面共用的动作行（R135 / E253）
  'app.account.settings': '账号设置',

  // 「云服务」卡的保存按钮（保存流程在 useSaveStoreConfig，文案走 app.storeConfig.*）
  'app.account.save': '保存',

  // 加载与失败
  'app.account.loadFailed': '账号状态加载失败。',
  'app.account.retry': '重试',
  'app.account.actionFailed': '操作失败，请重试。',

  // lastErrorCode / 动作失败的错误码文案（不显示服务端英文消息）
  'app.account.error.INVALID_GRANT': '登录凭据已失效，请重新登录。',
  'app.account.error.UNAUTHORIZED': '登录已过期，请重新登录。',
  'app.account.error.UNPROCESSABLE_CLOUD_UNCONFIGURED': '还没有配置可用的云服务地址。',
  'app.account.error.UPSTREAM_STORE_FAILED': '商店服务暂时不可用，请稍后再试。',
  'app.account.error.UPSTREAM_MAIL_FAILED': '邮件服务暂时不可用，请稍后再试。',
  'app.account.error.ACCOUNT_CONFLICT': '已处于登录状态，不能再次发起登录。',
  'app.account.error.generic': '操作失败，请重试。',
} as const

export default accountZh
