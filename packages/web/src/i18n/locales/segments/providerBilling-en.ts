// provider billing card and model pricing (specs/web R169 ③④⑤) — its own segment so parallel cards never
// edit one locale file; locales/en.ts merges it into the default export.
const providerBillingEn = {
  // R169 ③: the provider detail page's billing card.
  'app.providers.billing.title': 'Billing',
  'app.providers.billing.mode': 'Billing mode',
  'app.providers.billing.modeHint':
    'API-metered providers price each model with its own input and output unit prices; free and subscription usage costs nothing.',
  'app.providers.billing.mode.free': 'Free',
  'app.providers.billing.mode.subscription': 'Subscription',
  'app.providers.billing.mode.api': 'API metered',
  'app.providers.billing.currency': 'Currency',
  'app.providers.billing.note':
    'Each model costs what the input and output price in its model drawer says; models without a price are counted as unpriced.',
  // R169 ④: the model drawer's price section (api-mode providers only).
  'app.providers.models.drawer.pricing.input': 'Input price',
  'app.providers.models.drawer.pricing.output': 'Output price',
  'app.providers.models.drawer.pricing.unit': '{{symbol}} / 1M tokens',
  'app.providers.models.drawer.pricing.prefillHint': 'Prefilled from public prices — saving applies them.',
  'app.providers.models.drawer.pricing.invalid': 'The price must be a number of at least 0.',
  'app.providers.models.drawer.pricing.pair': 'Fill the input and output prices together.',
  // R169 ⑤: model list row pricing readouts (api-mode providers only).
  'app.providers.models.item.priceLine': 'In {{input}} · Out {{output}} {{currency}} / 1M',
  'app.providers.models.item.unpriced': 'No price',
}

export default providerBillingEn
