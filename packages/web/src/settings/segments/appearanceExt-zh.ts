// 外观偏好接线的新文案（specs/web/SPEC.md R151，卡 U21）——外观页接线行与
// 其聊天消费方新增的键，从基础包拆出以免 locales/zh.ts 超过 500 行；
// locales/zh.ts 将其并入默认导出。被移除行的旧键留在 appearance-zh 段
// （键无害，不渲染）。
const appearanceExtZh = {
  // 字体卡：网页安全字栈的选项文案（浏览器无法枚举系统字体，R151 ②）。
  'app.settings.appearance.font.serif': '衬线',
  'app.settings.appearance.font.mono': '等宽',
  'app.settings.appearance.font.typewriter': '打字机',
  // 代码块卡：代码风格四档（R151 ②）。
  'app.settings.appearance.code.style.github': 'GitHub（默认）',
  'app.settings.appearance.code.style.one': 'One',
  'app.settings.appearance.code.style.catppuccin': 'Catppuccin',
  'app.settings.appearance.code.style.gruvbox': 'Gruvbox',
  // 聊天消费方：代码块折叠（R151 ②）。
  'app.chat.markdown.collapse': '收起',
  'app.chat.markdown.expand': '展开',
  // 聊天消费方：长用户消息展开/收起（R151 ②）。
  'app.chat.user.collapse': '收起',
  'app.chat.user.expand': '展开',
  // 聊天消费方：对话锚点导航列与拖拽把手（R151 ②）。
  'app.chat.messages.anchor.aria': '对话锚点',
  'app.chat.layout.resize.aria': '拖拽调整对话宽度',
  // 聊天消费方：上下文用量圆环的悬停卡（R151 ② · 2026-12-14 重做为 Cherry 的圆环）。
  'app.chat.context.usageTitle': '上下文用量',
  'app.chat.context.usageLine': '已用 {{used}} / {{window}} Token（{{percent}}%）',
}

export default appearanceExtZh
