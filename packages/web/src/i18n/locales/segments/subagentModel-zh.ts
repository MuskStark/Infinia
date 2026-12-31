// subagent-model pill and default-model row (specs/web R169 ①②) — its own segment so parallel cards never
// edit one locale file; locales/zh.ts merges it into the default export.
const subagentModelZh = {
  // R169 ①: the default-model page's fourth row and its help tooltip
  // (the tooltip repeats R169's own sentence verbatim).
  'app.providers.default.subagent': '子代理模型',
  'app.providers.default.subagentHint': '`task` 子代理默认使用的模型；会话里单独设置过的以会话为准',
  // R169 ①: the row's follow wording differs from R167 — the role's null
  // follows the session's own model, not the default assistant model.
  'app.providers.default.subagentFollow': '跟随会话模型',
  // R169 ②: the chat-header pill — accessible name and the muted follow-state
  // text, the help tooltip, the follow entry's second line while the global
  // role is unset, and the failure toast.
  'app.chat.picker.subagent.label': '子代理模型',
  'app.chat.picker.subagent.hint': '改动只影响此后新建的子代理，已在运行的子代理不受影响。',
  'app.chat.picker.subagent.followSessionModel': '使用当前会话模型',
  'app.chat.picker.subagent.changeFailed': '子代理模型修改失败，请重试。',
  // specs/economy R2/R7/R170 (chat-header economy switch, the subagent
  // pill's auto row, the settings page's local-model row)
  'app.chat.header.economy.label': '经济模式',
  'app.chat.header.economy.hint': '开启后，简单重复的高消耗工作默认交给子代理，子代理自动选用最经济的模型。下一个回合起生效。',
  'app.chat.header.economy.autoModel': '子代理将自动使用：{{model}}',
  'app.chat.header.economy.changeFailed': '经济模式修改失败，请重试。',
  'app.chat.picker.subagent.autoModel': '经济模式 · 自动：{{model}}',
  'app.providers.default.economyLocal': '经济模式使用本地模型',
  'app.providers.default.economyLocalHint':
    '经济模式的子代理自动选模时，是否把本地模型（Ollama、LM Studio，或地址在本机的提供商）算作候选；本地模型零成本，开启后会被优先选中。',
}

export default subagentModelZh
