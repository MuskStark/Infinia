// Page-title strings (the F0.7 skeleton placeholders and error pages) —
// English bundle; locales/en.ts merges this into the default export. Keys
// mirror pages-zh.ts exactly; keys.test covers the parity. Kept in a segment
// so the main bundles stay under the 500-line rule.
const pagesEn = {
  'page.home.title': 'Home',
  'page.session.title': 'Session {{id}}',
  'page.workflows.title': 'Workflows',
  'page.workflow.title': 'Workflow {{id}}',
  'page.schedules.title': 'Schedules',
  'page.extensions.title': 'Extensions',
  'page.store.title': 'Store',
  // R31: the store is tier 2 — the route renders only this empty state.
  'page.store.hint': 'The plugin store is coming soon.',
  // R105 (card U13): the「Installed」entry under the empty state, leading to
  // the extensions overview.
  'page.store.installed': 'Installed',
  'page.settings.title': 'Settings · {{section}}',
  'page.about.title': 'About',
  'page.notFound.title': 'Page not found',
  'page.notFound.hint': 'No route matched this address.',
  'page.error.title': 'Something went wrong',
  'page.error.hint': 'This page could not be displayed.',
  // R124 (card U21, amended per the approved mockup) tools page: head, rail
  // list and stage copy.
  'page.tools.title': 'Tools',
  'page.tools.search': 'Search tools',
  'page.tools.manage': 'Manage MCP',
  'page.tools.list': 'Available · {{n}}',
  'page.tools.builtin': 'Built-in',
  'page.tools.builtinTools': 'Built-in · {{n}} tools',
  'page.tools.placeholder': 'Select a tool from the list',
  'page.tools.noMatch': 'No matching tools',
  'page.tools.empty': 'No tools available',
  // R124 ③ (2026-12-12 revision, card R9.7): a server whose listing failed
  // no longer holds the list back — it gets one line under it instead.
  'page.tools.unlisted': 'Could not load tools from {{n}} server(s)',
} as const

export default pagesEn
