// provider billing card and model pricing (specs/web R169 ③④⑤) — its own segment so parallel cards never
// edit one locale file; locales/zh.ts merges it into the default export.
const providerBillingZh = {
  // R169 ③: the provider detail page's 计费 card.
  'app.providers.billing.title': '计费',
  'app.providers.billing.mode': '计费模式',
  'app.providers.billing.modeHint': 'API 按量计费的提供商为每个模型单独设置输入、输出单价；免费与订阅的用量不计费。',
  'app.providers.billing.mode.free': '免费',
  'app.providers.billing.mode.subscription': '订阅',
  'app.providers.billing.mode.api': 'API 按量',
  'app.providers.billing.currency': '币种',
  'app.providers.billing.note': '每个模型的花费按它在模型抽屉里设置的输入、输出单价计算；未设价格的模型记为未计价。',
  // R169 ④: the model drawer's price section (api-mode providers only).
  'app.providers.models.drawer.pricing.input': '输入价格',
  'app.providers.models.drawer.pricing.output': '输出价格',
  'app.providers.models.drawer.pricing.unit': '{{symbol}} / 100 万 token',
  'app.providers.models.drawer.pricing.prefillHint': '已按公开价格预填，保存后生效',
  'app.providers.models.drawer.pricing.invalid': '价格必须是不小于 0 的数字。',
  'app.providers.models.drawer.pricing.pair': '输入与输出价格必须同时填写。',
  // R169 ⑤: model list row pricing readouts (api-mode providers only).
  'app.providers.models.item.priceLine': '输入 {{input}} · 输出 {{output}} {{currency}} / 1M',
  'app.providers.models.item.unpriced': '未设价格',
}

export default providerBillingZh
