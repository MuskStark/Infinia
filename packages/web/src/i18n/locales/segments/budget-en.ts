// Usage budget strings (the budget card on the usage page, specs/workflow
// R20) — split from the base bundle so every locale file stays under the
// 500-line rule; locales/en.ts merges this into the default export.
const budgetEn = {
  'app.settings.budget.title': 'Budget',
  'app.settings.budget.description':
    'Once usage in the window reaches a limit, workflow runs are refused (BUDGET_EXHAUSTED). Leave a limit empty for unlimited.',
  'app.settings.budget.windowHours': 'Window (hours)',
  'app.settings.budget.maxTokens': 'Token limit',
  'app.settings.budget.maxRequests': 'Request limit',
  'app.settings.budget.unlimited': 'Unlimited',
  'app.settings.budget.save': 'Save',
  'app.settings.budget.saved': 'Budget saved',
  'app.settings.budget.failed': 'Saving the budget failed.',
  'app.settings.budget.invalid': 'Enter a number greater than 0, or leave it empty.',
  // 〔2026-12-13 补〕the usage page's run-spend insight cell (S-10 R22 fold).
  'app.settings.usage.cards.workflowRuns': 'Workflow runs',
  'app.settings.usage.cards.workflowRunsHint': 'Tokens and requests spent by model work inside runs',
}

export default budgetEn
