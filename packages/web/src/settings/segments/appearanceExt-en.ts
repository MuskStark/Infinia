// English copy for the wired appearance preferences (specs/web/SPEC.md R151,
// card U21) — new keys for the appearance page's wired rows and their chat
// consumers, split from the base bundle so locales/en.ts stays under the
// 500-line rule; locales/en.ts merges this into the default export. Keys of
// removed rows stay in the appearance-en segment (harmless, never rendered).
const appearanceExtEn = {
  // Font card: web-safe font stack option labels (no font enumeration in a
  // browser page, R151 ②).
  'app.settings.appearance.font.serif': 'Serif',
  'app.settings.appearance.font.mono': 'Monospace',
  'app.settings.appearance.font.typewriter': 'Typewriter',
  // Code card: the four 代码风格 themes (R151 ②).
  'app.settings.appearance.code.style.github': 'GitHub (default)',
  'app.settings.appearance.code.style.one': 'One',
  'app.settings.appearance.code.style.catppuccin': 'Catppuccin',
  'app.settings.appearance.code.style.gruvbox': 'Gruvbox',
  // Chat consumers: code block collapse (R151 ②).
  'app.chat.markdown.collapse': 'Collapse',
  'app.chat.markdown.expand': 'Expand',
  // Chat consumers: long user message expand/collapse (R151 ②).
  'app.chat.user.collapse': 'Collapse',
  'app.chat.user.expand': 'Expand',
  // Chat consumers: the anchor navigation rail and the drag handle (R151 ②).
  'app.chat.messages.anchor.aria': 'Message anchors',
  'app.chat.layout.resize.aria': 'Drag to resize the conversation column',
  // Chat consumers: the context-usage ring's hover card (R151 ②, redrawn as Cherry's ring on 2026-12-14).
  'app.chat.context.usageTitle': 'Context usage',
  'app.chat.context.usageLine': '{{used}} / {{window}} tokens used ({{percent}}%)',
}

export default appearanceExtEn
