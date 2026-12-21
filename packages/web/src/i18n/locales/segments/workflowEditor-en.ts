// Workflow builder strings — aggregator (card E2, 2026-12-15 rebuild): the
// registered segment splits into four pairs (shell / inspector / run / chat);
// this file only spreads them, so locales/en.ts keeps its single import.
import workflowBuilderChatEn from './workflowBuilderChat-en.js'
import workflowBuilderInspectorEn from './workflowBuilderInspector-en.js'
import workflowBuilderRunEn from './workflowBuilderRun-en.js'
import workflowBuilderShellEn from './workflowBuilderShell-en.js'

const workflowEditorEn = {
  ...workflowBuilderShellEn,
  ...workflowBuilderInspectorEn,
  ...workflowBuilderRunEn,
  ...workflowBuilderChatEn,
}

export default workflowEditorEn
