// Chat composer strings added by the Cherry alignment cards of 2026-12-14 — split
// from the base bundle so every locale file stays under the 500-line rule;
// locales/zh.ts merges this into the default export. Card V-A (specs/web R155)
// appends the intake/resize/send-affordance strings; card W-D (specs/web
// R161) the prompt-suggestion ghost and its settings row.
const chatComposerZh: Record<string, string> = {
  'app.chat.attach.sent.meta': '附件',
  'app.chat.composer.send.empty': '先输入内容再发送',
  'app.chat.composer.send.enter': '发送（Enter）',
  'app.chat.composer.send.modEnter': '发送（{{mod}}+Enter）',
  'app.chat.composer.expand': '展开',
  'app.chat.composer.restore': '还原',
  'app.chat.composer.resizeHeight': '调整输入框高度',
  'app.chat.composer.heightSaveFailed': '输入框高度保存失败',
  'app.chat.composer.suggestion.accept': '接受',
  'app.settings.appearance.input.promptSuggestion': '输入建议',
  'app.settings.appearance.input.promptSuggestionHint':
    '助手回复后预测下一条输入，按 Tab 填入但不发送。会产生一次少量的额外模型请求。',
}

export default chatComposerZh
