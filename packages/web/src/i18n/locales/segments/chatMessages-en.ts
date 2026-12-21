// Chat messages strings added by the Cherry alignment cards of 2026-12-14 — split
// from the base bundle so every locale file stays under the 500-line rule;
// locales/en.ts merges this into the default export.
const chatMessagesEn: Record<string, string> = {
  // Card U-C: the settled meta line's throughput term (Cherry en-us
  // `chat.message.token_details.tokens_per_second_value`).
  'app.chat.meta.tokensPerSecond': '{{value}} Tokens/s',
  // Card V-C (specs/web R156): the floating scroll-to-bottom button (Cherry
  // en-us `chat.navigation.bottom`).
  'app.chat.messages.backToBottom': 'Back to bottom',
  // Card V-C: the token details hover card's rows — exactly the fields the
  // turn's usage carries, one row per field (Cherry en-us
  // `chat.message.token_details.*` labels).
  'app.chat.tokens.input': 'Input',
  'app.chat.tokens.output': 'Output',
  'app.chat.tokens.cached': 'Cached',
  'app.chat.tokens.total': 'Total',
  'app.chat.tokens.model': 'Model',
  'app.chat.tokens.duration': 'Duration',
  'app.chat.tokens.speed': 'Speed',
  'app.chat.tokens.durationValue': '{{value}}s',
  // Card V-G (specs/web R159): the transcript's context boundary divider
  // (Cherry en-us `chat.message.new.context`).
  'app.chat.messages.newContext': 'New Context',
}

export default chatMessagesEn
