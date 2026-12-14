// Chinese resources for the appearance page (card U2, specs/web/SPEC.md
// R71): the copy follows Cherry Studio's AppearanceSettings rows 1:1 (zh-cn
// locale as the source). Keys must mirror appearance-en.ts; keys.test
// covers the parity. Merged into zh.ts.
const appearanceZh = {
  'app.settings.appearance.saveFailed': '保存失败，已仅在本机生效。',

  // 主题卡片
  'app.settings.appearance.theme.title': '主题',
  'app.settings.appearance.theme.light': '浅色',
  'app.settings.appearance.theme.dark': '深色',
  'app.settings.appearance.theme.system': '系统',
  'app.settings.appearance.theme.colorPrimary': '主题颜色',
  'app.settings.appearance.theme.colorPrimaryHex': '主题颜色（十六进制）',

  // 显示卡片
  'app.settings.appearance.display.title': '显示',
  'app.settings.appearance.display.zoom': '缩放',
  'app.settings.appearance.display.zoom.reset': '重置',
  'app.settings.appearance.display.zoom.in': '放大',
  'app.settings.appearance.display.zoom.out': '缩小',
  'app.settings.appearance.display.menuStyle': '右键菜单样式',
  'app.settings.appearance.display.menuStyle.cherry': 'Cherry',
  'app.settings.appearance.display.menuStyle.native': '原生',
  'app.settings.appearance.display.listPosition.chat': '对话列表位置',
  'app.settings.appearance.display.listPosition.work': '任务列表位置',
  'app.settings.appearance.display.position.left': '左侧',
  'app.settings.appearance.display.position.right': '右侧',

  // 字体设置卡片
  'app.settings.appearance.font.title': '字体设置',
  'app.settings.appearance.font.global': '全局字体',
  'app.settings.appearance.font.code': '代码字体',
  'app.settings.appearance.font.default': '默认',

  // 输入快捷键标签
  'app.settings.appearance.shortcut.enter': 'Enter',
  'app.settings.appearance.shortcut.shiftEnter': 'Shift + Enter',
  'app.settings.appearance.shortcut.modEnter': '{{mod}} + Enter',

  // 输入设置卡片（渲染，未接线）
  'app.settings.appearance.input.title': '输入设置',
  'app.settings.appearance.input.sendShortcuts': '发送快捷键',
  'app.settings.appearance.input.newlineShortcuts': '换行快捷键',
  'app.settings.appearance.input.steerShortcuts': '引导快捷键',
  'app.settings.appearance.input.steerShortcutsHint':
    '智能体运行中时，用这个快捷键把消息立刻发进当前回合来引导它；用发送快捷键则排队，等这一轮结束后再发出。',
  'app.settings.appearance.input.suggestions': '智能体下一问建议',
  'app.settings.appearance.input.suggestionsHint':
    '智能体回复后预测下一条提问，按 Tab 填入但不发送。会产生一次少量的额外模型请求。',
  'app.settings.appearance.input.spellCheck': '拼写检查',
  'app.settings.appearance.input.showEstimatedTokens': '显示预估 Token 数',
  'app.settings.appearance.input.contextUsageFormat': '上下文用量显示格式',
  'app.settings.appearance.input.contextUsageFormat.compact': '紧凑',
  'app.settings.appearance.input.contextUsageFormat.exact': '精确',
  'app.settings.appearance.input.markdownInput': 'Markdown 渲染输入消息',
  'app.settings.appearance.input.pasteLongTextAsFile': '长文本粘贴为文件',
  'app.settings.appearance.input.confirmDeleteMessage': '删除消息前确认',

  // 消息设置卡片
  'app.settings.appearance.messages.title': '消息设置',
  'app.settings.appearance.messages.wideMode': '宽布局模式',
  'app.settings.appearance.messages.narrowResizable': '拖拽边缘调整对话宽度',
  'app.settings.appearance.messages.narrowResizableHint':
    '拖动对话区域左右边缘可调整居中宽度，双击可恢复默认宽度。',
  'app.settings.appearance.messages.serifFont': '使用衬线字体',
  'app.settings.appearance.messages.thoughtAutoCollapse': '思考内容自动折叠',
  'app.settings.appearance.messages.thoughtAutoCollapseHint': '从推理开始就默认折叠推理正文',
  'app.settings.appearance.messages.keepIntermediateText': '显示助手的中间文字',
  'app.settings.appearance.messages.keepIntermediateTextHint':
    '在回复中显示工具调用之间的助手文字；工具和推理内容仍保持折叠。',
  'app.settings.appearance.messages.expandLongUserMessages': '默认展开长用户消息',
  'app.settings.appearance.messages.expandLongUserMessagesHint':
    '默认完整显示较长的用户消息。手动展开或收起的消息会在本次会话中保留你的选择。',
  'app.settings.appearance.messages.scrollOnSend': '发送后滚动到最新消息',
  'app.settings.appearance.messages.scrollOnSendHint': '成功发送消息后，自动滚动到最新消息。',
  'app.settings.appearance.messages.showOutline': '显示消息大纲',
  'app.settings.appearance.messages.messageStyle': '消息样式',
  'app.settings.appearance.messages.messageStyle.plain': '简洁',
  'app.settings.appearance.messages.messageStyle.bubble': '气泡',
  'app.settings.appearance.messages.multiModelStyle': '多模型回答样式',
  'app.settings.appearance.messages.multiModelStyle.fold': '标签模式',
  'app.settings.appearance.messages.multiModelStyle.vertical': '纵向堆叠',
  'app.settings.appearance.messages.multiModelStyle.horizontal': '横向排列',
  'app.settings.appearance.messages.multiModelStyle.grid': '卡片布局',
  'app.settings.appearance.messages.navigation': '对话导航按钮',
  'app.settings.appearance.messages.navigation.none': '不显示',
  'app.settings.appearance.messages.navigation.anchor': '对话锚点',
  'app.settings.appearance.messages.messageFontSize': '消息字体大小',
  'app.settings.appearance.messages.messageFontSize.default': '默认',

  // 数学公式设置卡片（渲染，未接线）
  'app.settings.appearance.math.title': '数学公式设置',
  'app.settings.appearance.math.singleDollar': '启用 $...$',
  'app.settings.appearance.math.singleDollarHint': '渲染单个美元符号 $...$ 包裹的数学公式，默认启用。',

  // 代码块设置卡片（渲染，未接线）
  'app.settings.appearance.code.title': '代码块设置',
  'app.settings.appearance.code.codeStyle': '代码风格',
  'app.settings.appearance.code.codeEditorTheme': '代码编辑器',
  'app.settings.appearance.code.cherryDefault': 'Cherry（默认）',
  'app.settings.appearance.code.fancyBlock': '花式代码块',
  'app.settings.appearance.code.fancyBlockHint': '使用更美观的代码块样式，例如 HTML 卡片',
  'app.settings.appearance.code.codeEditor': '代码编辑器',
  'app.settings.appearance.code.showLineNumbers': '代码显示行号',
  'app.settings.appearance.code.codeCollapsible': '代码块可折叠',
  'app.settings.appearance.code.codeWrappable': '代码块可换行',

  // 代码执行卡片（渲染，未接线）
  'app.settings.appearance.codeExecution.title': '代码执行',
  'app.settings.appearance.codeExecution.tip':
    '可执行的代码块工具栏中会显示运行按钮，注意不要执行危险代码！',
  'app.settings.appearance.codeExecution.previewTools': '启用预览工具',
  'app.settings.appearance.codeExecution.previewToolsTip': '为 mermaid 等代码块渲染后的图像启用预览工具',

  // 自定义 CSS 卡片（渲染，未接线）
  'app.settings.appearance.customCss.title': '自定义 CSS',
  'app.settings.appearance.customCss.placeholder': '/* 这里写自定义 CSS */',
} as const

export default appearanceZh
