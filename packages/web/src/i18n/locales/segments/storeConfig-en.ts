// 〔2026-12-12 · card R10〕English copy for the three fields the store settings
// dialog (specs/web R136) and the account page's cloud-service card (R134)
// share (specs/store R1). Keys mirror segments/storeConfig-zh.ts; the parity
// test keeps the two bundles aligned.
const storeConfigEn = {
  'app.storeConfig.title': 'Store settings',
  'app.storeConfig.url.label': 'Server address',
  'app.storeConfig.url.placeholder': 'Leave empty to use the official service',
  'app.storeConfig.allowPrivate.label': 'Allow private network addresses',
  'app.storeConfig.allowPrivate.hint': 'For self-hosting and development only',
  'app.storeConfig.storeKey.label': 'Store public keys',
  'app.storeConfig.storeKey.hint': 'JSON: {"key id":"base64 public key"}',
  'app.storeConfig.storeKey.show': 'Show',
  'app.storeConfig.storeKey.hide': 'Hide',
  'app.storeConfig.error.url': 'Enter an address such as https://example.com, without a path.',
  'app.storeConfig.error.storeKey':
    'Enter a JSON object such as {"key id":"base64 public key"}, with at most 8 entries.',
  'app.storeConfig.error.generic': 'Saving failed.',
  'app.storeConfig.saved': 'Store settings saved',
} as const

export default storeConfigEn
