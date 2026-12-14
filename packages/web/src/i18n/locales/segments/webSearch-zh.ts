// Web search settings strings (specs/settings R34, specs/web R149) — split
// from the base bundle so every locale file stays under the 500-line rule;
// locales/zh.ts merges this into the default export.
const webSearchZh = {
  'app.settings.webSearch.description': '配置一个 SearXNG 实例作为联网搜索来源（开源，无需 API 密钥）。配置后，助手的 search-web 工具即可搜索网页。',
  'app.settings.webSearch.baseUrl': 'SearXNG 地址',
  'app.settings.webSearch.baseUrlPlaceholder': 'http://searx.lan:8080',
  'app.settings.webSearch.enabled': '启用联网搜索',
  'app.settings.webSearch.saved': '联网搜索设置已保存。',
  'app.settings.webSearch.saveFailed': '联网搜索设置保存失败。',
  'app.settings.webSearch.restartHint': '修改地址后需重启应用生效；「启用」开关即时生效。',
  'app.chat.webSearch.label': '联网搜索',
  'app.chat.webSearch.on': '已启用联网搜索',
  'app.chat.webSearch.off': '已关闭联网搜索',
  'app.chat.webSearch.unconfigured': '联网搜索未配置（设置 → 联网搜索）',
  'app.chat.webSearch.toggleFailed': '联网搜索开关保存失败。',
}

export default webSearchZh
