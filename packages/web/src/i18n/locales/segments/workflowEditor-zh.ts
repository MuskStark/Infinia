// 工作流编排器字符串 — 聚合器（卡 E2，2026-12-15 重建）：注册的 segment 拆成
// 四对（shell / inspector / run / chat），本文件只展开它们，locales/zh.ts 的
// 导入保持不变。
import workflowBuilderChatZh from './workflowBuilderChat-zh.js'
import workflowBuilderInspectorZh from './workflowBuilderInspector-zh.js'
import workflowBuilderRunZh from './workflowBuilderRun-zh.js'
import workflowBuilderShellZh from './workflowBuilderShell-zh.js'

const workflowEditorZh = {
  ...workflowBuilderShellZh,
  ...workflowBuilderInspectorZh,
  ...workflowBuilderRunZh,
  ...workflowBuilderChatZh,
}

export default workflowEditorZh
