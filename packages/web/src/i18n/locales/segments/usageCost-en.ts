// usage page cost card (specs/web R169 ⑥) — its own segment so parallel cards never
// edit one locale file; locales/en.ts merges it into the default export.
const usageCostEn = {
  'app.settings.usage.cost.unpriced': 'Unpriced · {{tokens}} Tokens',
  'app.settings.usage.cost.unpricedHint':
    'These tokens belong to models of an API-billed provider without a price, or to sessions that never chose a model; add prices in the provider’s model drawer to count them.',
  'app.settings.usage.table.cost': 'Cost',
}

export default usageCostEn
