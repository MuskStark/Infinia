// 工作流编排器字符串（卡 E5b）—「AI 协作」面板（2026-12-21 重写）；本对只归
// E5b 写入，键与 workflowBuilderChat-en.ts 完全一致（keys.test）。
const workflowBuilderChatZh = {
  // 启动按钮与面板
  'app.workflow.builder.chat.title': 'AI 协作',
  'app.workflow.builder.chat.collapse': '收起对话',
  'app.workflow.builder.chat.expand': '展开对话',
  'app.workflow.builder.chat.clear': '清空对话',

  // 会话区
  'app.workflow.builder.chat.hint': '描述你想要的流程，AI 会直接画在画布上。每一步都可以撤销，保存由你决定。',
  'app.workflow.builder.chat.thinking': '思考中…',
  'app.workflow.builder.chat.tool.calling': '正在调用 {{name}}…',
  'app.workflow.builder.chat.failed': '这次对话没有完成。',
  'app.workflow.builder.chat.noModel': '还没有选择默认模型，AI 协作需要一个模型来画流程。',
  'app.workflow.builder.chat.noModel.action': '去选择模型',

  // 改动回执
  'app.workflow.builder.chat.edit.badge':
    '+{{addedNodes}} / −{{removedNodes}} / ~{{updatedNodes}} 个节点 · +{{addedEdges}} / −{{removedEdges}} 条连线',
  'app.workflow.builder.chat.edit.locate': '在画布上查看',
  'app.workflow.builder.chat.canvasEditing': 'AI 正在编辑画布…',
  'app.workflow.builder.chat.edit.invalid': 'AI 的一处改动未通过校验，已跳过。',
  // 复数键：中文两种拼法相同，为与英文分段保持键集合一致而都写出。
  'app.workflow.builder.chat.selection_one': '会结合选中的 {{count}} 个节点',
  'app.workflow.builder.chat.selection_other': '会结合选中的 {{count}} 个节点',

  // 示例提示
  'app.workflow.builder.chat.example.read': '读取一个文件，用 AI 总结后写回',
  'app.workflow.builder.chat.example.branch': '加一个条件：内容为空时走另一条分支',
  'app.workflow.builder.chat.example.fix': '检查这个流程，补上缺少的参数',

  // 输入区
  'app.workflow.builder.chat.composer.aria': '对话输入',
  'app.workflow.builder.chat.composer.placeholder': '描述你想要的流程…',
  'app.workflow.builder.chat.send': '发送',
  'app.workflow.builder.chat.stop': '停止',
}

export default workflowBuilderChatZh
