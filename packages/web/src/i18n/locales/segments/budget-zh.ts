// Usage budget strings (the 预算 card on the usage page, specs/workflow R20)
// — split from the base bundle so every locale file stays under the 500-line
// rule; locales/zh.ts merges this into the default export.
const budgetZh = {
  'app.settings.budget.title': '预算',
  'app.settings.budget.description': '在窗口内用量达到上限后，工作流运行会被拒绝（BUDGET_EXHAUSTED）。留空表示不限制。',
  'app.settings.budget.windowHours': '窗口（小时）',
  'app.settings.budget.maxTokens': 'Token 上限',
  'app.settings.budget.maxRequests': '请求数上限',
  'app.settings.budget.unlimited': '不限制',
  'app.settings.budget.save': '保存',
  'app.settings.budget.saved': '预算已保存',
  'app.settings.budget.failed': '保存预算失败。',
  'app.settings.budget.invalid': '请填写大于 0 的数字，或留空。',
  // 〔2026-12-13 补〕用量页的运行用量格（S-10 R22 的 run.usage 折叠）。
  'app.settings.usage.cards.workflowRuns': '工作流运行',
  'app.settings.usage.cards.workflowRunsHint': '运行内模型请求花掉的 token 与请求数',
}

export default budgetZh
