// usage page cost card (specs/web R169 ⑥) — its own segment so parallel cards never
// edit one locale file; locales/zh.ts merges it into the default export.
const usageCostZh = {
  'app.settings.usage.cost.unpriced': '未计价 · {{tokens}} Tokens',
  'app.settings.usage.cost.unpricedHint':
    '这些用量的模型属于 API 按量计费的提供商但没有设置价格，或来自从未选定模型的会话；在提供商的模型抽屉里补上价格后即可计入。',
  'app.settings.usage.table.cost': '花费',
}

export default usageCostZh
