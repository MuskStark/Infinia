// subagent-model pill and default-model row (specs/web R169 ①②) — its own segment so parallel cards never
// edit one locale file; locales/en.ts merges it into the default export.
const subagentModelEn = {
  // R169 ①: the default-model page's fourth row and its help tooltip.
  'app.providers.default.subagent': 'Subagent model',
  'app.providers.default.subagentHint': 'The model `task` subagents use by default; a session that set its own keeps it',
  // R169 ①: the row's follow wording differs from R167 — the role's null
  // follows the session's own model, not the default assistant model.
  'app.providers.default.subagentFollow': 'Follow the session model',
  // R169 ②: the chat-header pill — accessible name and the muted follow-state
  // text, the help tooltip, the follow entry's second line while the global
  // role is unset, and the failure toast.
  'app.chat.picker.subagent.label': 'Subagent model',
  'app.chat.picker.subagent.hint': 'The change only affects subagents created afterwards; running ones are untouched.',
  'app.chat.picker.subagent.followSessionModel': 'Use the current session model',
  'app.chat.picker.subagent.changeFailed': 'Failed to change the subagent model, please retry.',
  // specs/economy R2/R7/R170 (chat-header economy switch, the subagent
  // pill's auto row, the settings page's local-model row)
  'app.chat.header.economy.label': 'Economy mode',
  'app.chat.header.economy.hint':
    'Simple, repetitive, token-heavy work is handed to subagents by default, and they automatically use the most economical model. Takes effect from the next turn.',
  'app.chat.header.economy.autoModel': 'Subagents will automatically use: {{model}}',
  'app.chat.header.economy.changeFailed': 'Could not change economy mode. Please try again.',
  'app.chat.picker.subagent.autoModel': 'Economy mode · automatic: {{model}}',
  'app.providers.default.economyLocal': 'Use local models in economy mode',
  'app.providers.default.economyLocalHint':
    'Whether local models (Ollama, LM Studio, or a provider addressed on this machine) count as candidates when economy mode picks a subagent model automatically; local models cost nothing and are picked first when this is on.',
}

export default subagentModelEn
