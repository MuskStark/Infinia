// chat turn cost and task card cost (specs/web R169 ⑦⑧) — its own segment so parallel cards never
// edit one locale file; locales/zh.ts merges it into the default export.
const chatCostZh = {
  // R169 ⑦: the token details card's 「花费」 row; the amounts themselves are
  // Intl currency formatting output (symbols never live in copy).
  'app.chat.cost.total': '花费',
  'app.chat.cost.split': '输入 {{input}} · 输出 {{output}}',
}

export default chatCostZh
