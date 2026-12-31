// chat turn cost and task card cost (specs/web R169 ⑦⑧) — its own segment so parallel cards never
// edit one locale file; locales/en.ts merges it into the default export.
const chatCostEn = {
  // R169 ⑦: the token details card's cost row; the amounts themselves are
  // Intl currency formatting output (symbols never live in copy).
  'app.chat.cost.total': 'Cost',
  'app.chat.cost.split': 'Input {{input}} · Output {{output}}',
}

export default chatCostEn
