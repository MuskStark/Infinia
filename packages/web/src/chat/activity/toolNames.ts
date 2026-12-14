// Display names for the built-in tools (§9.4 walkthrough fix 3): the server
// addresses tools by their identifiers and phrases approval prose in English
// developer messages, so the frontend owns the user-facing wording. The ten
// protocol tool names map to i18n keys; anything else (MCP tools) has no
// translation and keeps its raw identifier.
export type ToolNameKey =
  | 'app.chat.tool.name.read-file'
  | 'app.chat.tool.name.write-file'
  | 'app.chat.tool.name.edit-file'
  | 'app.chat.tool.name.list-dir'
  | 'app.chat.tool.name.search'
  | 'app.chat.tool.name.run-command'
  | 'app.chat.tool.name.todo'
  | 'app.chat.tool.name.fetch'
  | 'app.chat.tool.name.search-web'
  | 'app.chat.tool.name.ask-user'
  | 'app.chat.tool.name.computer'

const NAME_KEYS: Readonly<Record<string, ToolNameKey>> = {
  'read-file': 'app.chat.tool.name.read-file',
  'write-file': 'app.chat.tool.name.write-file',
  'edit-file': 'app.chat.tool.name.edit-file',
  'list-dir': 'app.chat.tool.name.list-dir',
  search: 'app.chat.tool.name.search',
  'run-command': 'app.chat.tool.name.run-command',
  todo: 'app.chat.tool.name.todo',
  fetch: 'app.chat.tool.name.fetch',
  'search-web': 'app.chat.tool.name.search-web',
  'ask-user': 'app.chat.tool.name.ask-user',
  computer: 'app.chat.tool.name.computer',
}

/** The i18n key of a built-in tool's display name, or null for foreign tools. */
export function toolNameKey(tool: string): ToolNameKey | null {
  return NAME_KEYS[tool] ?? null
}
