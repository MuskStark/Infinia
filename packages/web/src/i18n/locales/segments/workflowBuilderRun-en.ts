// Builder test-run dialog + Runs panel strings (card E4, 2026-12-15) — one of
// the three pairs the workflowEditor segment aggregator spreads; keys live
// under the builder namespace. zh and en carry the same key set (keys.test).
const workflowBuilderRunEn = {
  // Test-run dialog
  'app.workflow.builder.run.title': 'Test run',
  'app.workflow.builder.run.subtitle': '{{name}} · {{nodes}} nodes',
  'app.workflow.builder.run.permission': 'Permission mode',
  'app.workflow.builder.run.manualHint': 'These inputs are used only for this manual run.',
  'app.workflow.builder.run.advancedJson': 'Advanced JSON input',
  'app.workflow.builder.run.advancedJsonPlaceholder': '{"field": value} (overrides the fields above)',
  'app.workflow.builder.run.jsonInvalid': 'The advanced input is not a valid JSON object',
  'app.workflow.builder.run.requiredAlert': 'Fill in the required fields before running: {{names}}',
  'app.workflow.builder.run.nameSeparator': ', ',
  'app.workflow.builder.run.cancelDialog': 'Cancel',

  // Runs panel
  'app.workflow.builder.run.status.queued': 'Queued',
  'app.workflow.builder.run.completedIn': 'Completed in {{duration}}',
  'app.workflow.builder.run.cancel': 'Cancel run',
  'app.workflow.builder.run.runAgain': 'Run again',
  'app.workflow.builder.run.stepResult': 'Step result',
  'app.workflow.builder.run.resultTruncated': '(result truncated)',
  'app.workflow.builder.run.triggers': 'Schedules & Webhooks',
  'app.workflow.builder.run.empty': 'No runs yet — start a test run.',

  // Step titles when a node carries no label (kind names)
  'app.workflow.builder.run.kind.start': 'Start',
  'app.workflow.builder.run.kind.tool': 'Tool',
  'app.workflow.builder.run.kind.condition': 'Condition',
  'app.workflow.builder.run.kind.llm': 'AI generation',
  'app.workflow.builder.run.kind.note': 'Note',
}

export default workflowBuilderRunEn
