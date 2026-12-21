// Chat messages strings added by the Cherry alignment cards of 2026-12-14 — split
// from the base bundle so every locale file stays under the 500-line rule;
// locales/zh.ts merges this into the default export.
const chatMessagesZh: Record<string, string> = {
  // Card U-C: the settled meta line's throughput term (Cherry zh-cn
  // `chat.message.token_details.tokens_per_second_value`).
  'app.chat.meta.tokensPerSecond': '{{value}} Token/秒',
  // Card V-C (specs/web R156): the floating scroll-to-bottom button (Cherry
  // zh-cn `chat.navigation.bottom`).
  'app.chat.messages.backToBottom': '回到底部',
  // Card V-C: the token details hover card's rows — exactly the fields the
  // turn's usage carries, one row per field (Cherry zh-cn
  // `chat.message.token_details.*` labels).
  'app.chat.tokens.input': '输入',
  'app.chat.tokens.output': '输出',
  'app.chat.tokens.cached': '缓存',
  'app.chat.tokens.total': '总计',
  'app.chat.tokens.model': '模型',
  'app.chat.tokens.duration': '时长',
  'app.chat.tokens.speed': '速度',
  'app.chat.tokens.durationValue': '{{value}} 秒',
  // Card V-G (specs/web R159): the transcript's context boundary divider
  // (Cherry zh-cn `chat.message.new.context`).
  'app.chat.messages.newContext': '清除上下文',
}

export default chatMessagesZh
