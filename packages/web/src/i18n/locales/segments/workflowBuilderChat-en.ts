// Workflow builder strings (card E5b) — the "Co-author with AI" panel
// (rewritten 2026-12-21); only E5b writes this pair, and the key set matches
// workflowBuilderChat-zh.ts exactly (keys.test).
const workflowBuilderChatEn = {
  // Launcher and panel
  'app.workflow.builder.chat.title': 'Co-author with AI',
  'app.workflow.builder.chat.collapse': 'Collapse conversation',
  'app.workflow.builder.chat.expand': 'Expand conversation',
  'app.workflow.builder.chat.clear': 'Clear conversation',

  // Conversation
  'app.workflow.builder.chat.hint':
    'The AI draws straight onto the canvas as you describe the flow. Every step can be undone, and nothing is saved until you save.',
  'app.workflow.builder.chat.thinking': 'Thinking…',
  'app.workflow.builder.chat.tool.calling': 'Calling {{name}}…',
  'app.workflow.builder.chat.failed': 'This turn did not finish.',
  'app.workflow.builder.chat.noModel': 'No default model is selected yet — the AI co-author needs one to draw a flow.',
  'app.workflow.builder.chat.noModel.action': 'Choose a model',

  // Edit receipts
  'app.workflow.builder.chat.edit.badge':
    '+{{addedNodes}} / −{{removedNodes}} / ~{{updatedNodes}} nodes · +{{addedEdges}} / −{{removedEdges}} connections',
  'app.workflow.builder.chat.edit.locate': 'Show on canvas',
  'app.workflow.builder.chat.canvasEditing': 'The AI is editing the canvas…',
  'app.workflow.builder.chat.edit.invalid': 'One AI edit did not pass validation and was skipped.',
  // Plural keys: zh spells both forms the same to keep the key sets identical.
  'app.workflow.builder.chat.selection_one': 'Works with the {{count}} selected node',
  'app.workflow.builder.chat.selection_other': 'Works with the {{count}} selected nodes',

  // Example prompts
  'app.workflow.builder.chat.example.read': 'Read a file, summarize it with AI and write it back',
  'app.workflow.builder.chat.example.branch':
    'Add a condition: when the content is empty, take another branch',
  'app.workflow.builder.chat.example.fix': 'Check this flow and fill in the missing parameters',

  // Composer
  'app.workflow.builder.chat.composer.aria': 'Conversation input',
  'app.workflow.builder.chat.composer.placeholder': 'Describe the flow you want…',
  'app.workflow.builder.chat.send': 'Send',
  'app.workflow.builder.chat.stop': 'Stop',
}

export default workflowBuilderChatEn
