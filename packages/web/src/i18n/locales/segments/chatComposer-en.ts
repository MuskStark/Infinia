// Chat composer strings added by the Cherry alignment cards of 2026-12-14 — split
// from the base bundle so every locale file stays under the 500-line rule;
// locales/en.ts merges this into the default export. Card V-A (specs/web R155)
// appends the intake/resize/send-affordance strings; card W-D (specs/web
// R161) the prompt-suggestion ghost and its settings row.
const chatComposerEn: Record<string, string> = {
  'app.chat.attach.sent.meta': 'Attachment',
  'app.chat.composer.send.empty': 'Type a message first',
  'app.chat.composer.send.enter': 'Send (Enter)',
  'app.chat.composer.send.modEnter': 'Send ({{mod}}+Enter)',
  'app.chat.composer.expand': 'Expand',
  'app.chat.composer.restore': 'Restore',
  'app.chat.composer.resizeHeight': 'Resize input height',
  'app.chat.composer.heightSaveFailed': 'Could not save the composer height',
  'app.chat.composer.suggestion.accept': 'to accept',
  'app.settings.appearance.input.promptSuggestion': 'Prompt suggestions',
  'app.settings.appearance.input.promptSuggestionHint':
    'Predicts the next input after the assistant replies. Tab fills it in without sending. Uses a small extra model request.',
}

export default chatComposerEn
