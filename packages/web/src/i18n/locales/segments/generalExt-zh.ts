// General-page wiring strings (the 启动/网络/运行/智能体/开发者 cards, specs/web
// R86 〔2026-12-13 补〕) — split from the base bundle so every locale file
// stays under the 500-line rule; locales/zh.ts merges this into the default
// export.
const generalExtZh = {
  'app.settings.general.desktopOnly': '桌面端可用',
  'app.settings.general.tray.required': '需要先显示托盘图标',
  'app.settings.general.launch.totrayHint': '下次启动应用时生效。',
  'app.settings.general.proxy.hint':
    '应用内网页请求即时生效；模型请求走后端直连，重启应用后按新代理发起。',
  'app.settings.general.proxy.server': '代理地址',
  'app.settings.general.proxy.testOk': '连接成功（HTTP {{status}}）',
  'app.settings.general.proxy.testFailed': '连接失败 {{message}}',
  'app.settings.general.hardwareAccelerationHint': '重启应用后生效。',
  'app.settings.general.power.preventSleepTip': '回合运行期间保持系统唤醒。',
  'app.settings.general.agent.languageCustomOption': '自定义…',
  'app.settings.general.developer.devtools': '打开开发者工具',
  'app.settings.general.developer.devtoolsOpen': '打开',
  'app.settings.general.developer.devtoolsBrowser': '请使用浏览器自带的开发者工具。',
}

export default generalExtZh
