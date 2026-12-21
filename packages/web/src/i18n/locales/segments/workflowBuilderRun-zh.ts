// Builder test-run dialog + Runs panel strings (card E4, 2026-12-15) — one of
// the three pairs the workflowEditor segment aggregator spreads; keys live
// under the builder namespace. zh and en carry the same key set (keys.test).
const workflowBuilderRunZh = {
  // Test-run dialog
  'app.workflow.builder.run.title': '测试运行',
  'app.workflow.builder.run.subtitle': '{{name}} · {{nodes}} 个节点',
  'app.workflow.builder.run.permission': '权限模式',
  'app.workflow.builder.run.manualHint': '这些输入仅用于本次手动运行。',
  'app.workflow.builder.run.advancedJson': '高级 JSON 输入',
  'app.workflow.builder.run.advancedJsonPlaceholder': '{"字段": 值}（覆盖上方表单值）',
  'app.workflow.builder.run.jsonInvalid': '高级输入不是合法的 JSON 对象',
  'app.workflow.builder.run.requiredAlert': '运行前请先填写必填项：{{names}}',
  'app.workflow.builder.run.nameSeparator': '、',
  'app.workflow.builder.run.cancelDialog': '取消',

  // Runs panel
  'app.workflow.builder.run.status.queued': '排队中',
  'app.workflow.builder.run.completedIn': '已完成，耗时 {{duration}}',
  'app.workflow.builder.run.cancel': '取消运行',
  'app.workflow.builder.run.runAgain': '再次运行',
  'app.workflow.builder.run.stepResult': '运行结果',
  'app.workflow.builder.run.resultTruncated': '（结果已截断）',
  'app.workflow.builder.run.triggers': '定时与 Webhook',
  'app.workflow.builder.run.empty': '还没有运行——开始一次测试运行。',

  // Step titles when a node carries no label (kind names)
  'app.workflow.builder.run.kind.start': '开始',
  'app.workflow.builder.run.kind.tool': '工具',
  'app.workflow.builder.run.kind.condition': '条件',
  'app.workflow.builder.run.kind.llm': 'AI 生成',
  'app.workflow.builder.run.kind.note': '便签',
}

export default workflowBuilderRunZh
