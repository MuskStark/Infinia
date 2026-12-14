// English resources for the appearance page (card U2, specs/web/SPEC.md
// R71): the copy follows Cherry Studio's AppearanceSettings rows 1:1 —
// theme, primary colour, display (zoom / context-menu style / list
// positions), font settings and the downstream chat preference, code
// execution and custom CSS cards. Keys must mirror appearance-zh.ts;
// keys.test covers the parity. Merged into en.ts.
const appearanceEn = {
  'app.settings.appearance.saveFailed': 'Saving failed — the change applies on this device only.',

  // 主题 card
  'app.settings.appearance.theme.title': 'Theme',
  'app.settings.appearance.theme.light': 'Light',
  'app.settings.appearance.theme.dark': 'Dark',
  'app.settings.appearance.theme.system': 'System',
  'app.settings.appearance.theme.colorPrimary': 'Primary color',
  'app.settings.appearance.theme.colorPrimaryHex': 'Primary color (hex)',

  // 显示 card
  'app.settings.appearance.display.title': 'Display',
  'app.settings.appearance.display.zoom': 'Page zoom',
  'app.settings.appearance.display.zoom.reset': 'Reset',
  'app.settings.appearance.display.zoom.in': 'Zoom in',
  'app.settings.appearance.display.zoom.out': 'Zoom out',
  'app.settings.appearance.display.menuStyle': 'Context menu style',
  'app.settings.appearance.display.menuStyle.cherry': 'Cherry',
  'app.settings.appearance.display.menuStyle.native': 'Native',
  'app.settings.appearance.display.listPosition.chat': 'Conversation list position',
  'app.settings.appearance.display.listPosition.work': 'Task list position',
  'app.settings.appearance.display.position.left': 'Left',
  'app.settings.appearance.display.position.right': 'Right',

  // 字体设置 card
  'app.settings.appearance.font.title': 'Font settings',
  'app.settings.appearance.font.global': 'Global font',
  'app.settings.appearance.font.code': 'Code font',
  'app.settings.appearance.font.default': 'Default',

  // Composer shortcut labels
  'app.settings.appearance.shortcut.enter': 'Enter',
  'app.settings.appearance.shortcut.shiftEnter': 'Shift + Enter',
  'app.settings.appearance.shortcut.modEnter': '{{mod}} + Enter',

  // 输入设置 card (rendered, not wired)
  'app.settings.appearance.input.title': 'Input settings',
  'app.settings.appearance.input.sendShortcuts': 'Send shortcuts',
  'app.settings.appearance.input.newlineShortcuts': 'Line break shortcut',
  'app.settings.appearance.input.steerShortcuts': 'Steer shortcut',
  'app.settings.appearance.input.steerShortcutsHint':
    'While an Agent is running, this sends your message into the current turn right away to steer it; the send shortcut queues it until the turn ends.',
  'app.settings.appearance.input.suggestions': 'Agent prompt suggestions',
  'app.settings.appearance.input.suggestionsHint':
    'Predict one next prompt after an Agent replies. Tab fills it without sending. Uses a small extra model request.',
  'app.settings.appearance.input.spellCheck': 'Spell check',
  'app.settings.appearance.input.showEstimatedTokens': 'Show estimated tokens',
  'app.settings.appearance.input.contextUsageFormat': 'Context usage format',
  'app.settings.appearance.input.contextUsageFormat.compact': 'Compact',
  'app.settings.appearance.input.contextUsageFormat.exact': 'Exact',
  'app.settings.appearance.input.markdownInput': 'Markdown render input message',
  'app.settings.appearance.input.pasteLongTextAsFile': 'Paste long text as file',
  'app.settings.appearance.input.confirmDeleteMessage': 'Confirm before deleting messages',

  // 消息设置 card
  'app.settings.appearance.messages.title': 'Message settings',
  'app.settings.appearance.messages.wideMode': 'Wide layout mode',
  'app.settings.appearance.messages.narrowResizable': 'Drag edges to resize conversation width',
  'app.settings.appearance.messages.narrowResizableHint':
    'Drag the left or right edge of the conversation area to adjust its width (double-click to reset).',
  'app.settings.appearance.messages.serifFont': 'Use serif font',
  'app.settings.appearance.messages.thoughtAutoCollapse': 'Collapse thought content',
  'app.settings.appearance.messages.thoughtAutoCollapseHint': 'Keep reasoning collapsed by default from the start',
  'app.settings.appearance.messages.keepIntermediateText': 'Show intermediate assistant text',
  'app.settings.appearance.messages.keepIntermediateTextHint':
    'Keep assistant text between tool calls in the response while tools and reasoning stay folded.',
  'app.settings.appearance.messages.expandLongUserMessages': 'Expand long user messages by default',
  'app.settings.appearance.messages.expandLongUserMessagesHint':
    'Show long user messages in full by default. Messages you manually expand or collapse keep your choice for this session.',
  'app.settings.appearance.messages.scrollOnSend': 'Scroll to the latest message on send',
  'app.settings.appearance.messages.scrollOnSendHint':
    'Automatically scroll to the latest message after successfully sending a message.',
  'app.settings.appearance.messages.showOutline': 'Show message outline',
  'app.settings.appearance.messages.messageStyle': 'Message style',
  'app.settings.appearance.messages.messageStyle.plain': 'Plain',
  'app.settings.appearance.messages.messageStyle.bubble': 'Bubble',
  'app.settings.appearance.messages.multiModelStyle': 'Group style',
  'app.settings.appearance.messages.multiModelStyle.fold': 'Fold view',
  'app.settings.appearance.messages.multiModelStyle.vertical': 'Stacked view',
  'app.settings.appearance.messages.multiModelStyle.horizontal': 'Side by side',
  'app.settings.appearance.messages.multiModelStyle.grid': 'Grid layout',
  'app.settings.appearance.messages.navigation': 'Navigation bar',
  'app.settings.appearance.messages.navigation.none': 'None',
  'app.settings.appearance.messages.navigation.anchor': 'Message anchor',
  'app.settings.appearance.messages.messageFontSize': 'Message font size',
  'app.settings.appearance.messages.messageFontSize.default': 'Default',

  // 数学公式设置 card (rendered, not wired)
  'app.settings.appearance.math.title': 'Math settings',
  'app.settings.appearance.math.singleDollar': 'Enable $...$',
  'app.settings.appearance.math.singleDollarHint':
    'Render math equations quoted by single dollar signs $...$. Default is enabled.',

  // 代码块设置 card (rendered, not wired)
  'app.settings.appearance.code.title': 'Code block settings',
  'app.settings.appearance.code.codeStyle': 'Code style',
  'app.settings.appearance.code.codeEditorTheme': 'Code editor',
  'app.settings.appearance.code.cherryDefault': 'Cherry (default)',
  'app.settings.appearance.code.fancyBlock': 'Fancy code block',
  'app.settings.appearance.code.fancyBlockHint': 'Enable fancy style for code block, e.g., html card',
  'app.settings.appearance.code.codeEditor': 'Code editor',
  'app.settings.appearance.code.showLineNumbers': 'Show line numbers in code',
  'app.settings.appearance.code.codeCollapsible': 'Code block collapsible',
  'app.settings.appearance.code.codeWrappable': 'Code block wrappable',

  // 代码执行 card (rendered, not wired)
  'app.settings.appearance.codeExecution.title': 'Code execution',
  'app.settings.appearance.codeExecution.tip':
    'The run button will be displayed in the toolbar of executable code blocks, please do not execute dangerous code!',
  'app.settings.appearance.codeExecution.previewTools': 'Enable preview tools',
  'app.settings.appearance.codeExecution.previewToolsTip':
    'Enable preview tools for images rendered from code blocks such as mermaid',

  // 自定义 CSS card (rendered, not wired)
  'app.settings.appearance.customCss.title': 'Custom CSS',
  'app.settings.appearance.customCss.placeholder': '/* Put custom CSS here */',
} as const

export default appearanceEn
