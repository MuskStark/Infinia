// 〔2026-12-12 · 卡 R10〕商店设置对话框（specs/web R136）与账号页「云服务」卡（R134）共用的
// 三个字段的中文文案（specs/store R1 的配置）。组件是 store/config/StoreConfigFields.tsx，
// 两个界面共用同一份表单。仅本前缀的键可追加：app.storeConfig.*
const storeConfigZh = {
  'app.storeConfig.title': '商店设置',
  'app.storeConfig.url.label': '服务器地址',
  'app.storeConfig.url.placeholder': '留空使用官方服务',
  'app.storeConfig.allowPrivate.label': '允许连接内网地址',
  'app.storeConfig.allowPrivate.hint': '仅用于自托管与开发',
  'app.storeConfig.storeKey.label': '商店公钥',
  'app.storeConfig.storeKey.hint': 'JSON：{"密钥 id":"base64 公钥"}',
  'app.storeConfig.storeKey.show': '展开',
  'app.storeConfig.storeKey.hide': '收起',
  'app.storeConfig.error.url': '请输入形如 https://example.com 的地址，不带路径。',
  'app.storeConfig.error.storeKey': '请输入 JSON 对象：{"密钥 id":"base64 公钥"}，最多 8 项。',
  'app.storeConfig.error.generic': '保存失败。',
  'app.storeConfig.saved': '商店设置已保存',
} as const

export default storeConfigZh
