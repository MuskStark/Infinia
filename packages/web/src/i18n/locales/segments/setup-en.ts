// English resources for the F6.2 first-run wizard, moved here from en.ts
// (2026-12-04, card W4) so the locale roots stay under the 500-line rule —
// the same segment pattern the tools/workflow/settings/providers sections
// already use. The settings page reuses several of these keys (Test
// connection, Sync models, the sync failure line), so this segment is
// loaded in both. Keys must stay in sync with setup-zh.ts (keys.test
// covers the parity).
const setupEn = {
  'app.setup.title': 'Welcome to Infinia',
  'app.setup.subtitle': 'Connect a model provider first — three steps and you are done.',
  'app.setup.step.provider': 'Provider',
  'app.setup.step.model': 'Default model',
  'app.setup.step.sandbox': 'Sandbox level',
  'app.setup.provider.existing': 'Existing providers',
  'app.setup.provider.existing.loading': 'Loading providers…',
  'app.setup.provider.existing.empty': 'No providers yet — add one below.',
  'app.setup.provider.addTitle': 'Add a new provider',
  'app.setup.provider.type': 'Provider type',
  'app.setup.provider.type.openai-compatible': 'OpenAI compatible',
  'app.setup.provider.type.anthropic': 'Anthropic',
  'app.setup.provider.type.gemini': 'Gemini',
  'app.setup.provider.name': 'Name',
  'app.setup.provider.namePlaceholder': 'e.g. DeepSeek official',
  'app.setup.provider.baseUrl': 'API base URL',
  'app.setup.provider.baseUrlPlaceholder': 'https://api.example.com/v1',
  'app.setup.provider.apiKey': 'API key',
  'app.setup.provider.apiKeyPlaceholder': 'sk-…',
  'app.setup.provider.noKey': 'No API key',
  'app.setup.provider.test': 'Test connection',
  'app.setup.provider.test.testing': 'Testing the connection…',
  'app.setup.provider.test.ok': 'Connected, latency {{latency}} ms',
  'app.setup.provider.test.failed': 'Connection failed: {{message}}',
  'app.setup.provider.test.failedFallback': 'Connection failed.',
  'app.setup.provider.added': 'Provider {{name}} added — keep testing or move on.',
  'app.setup.provider.next': 'Next',
  'app.setup.back': 'Back',
  'app.setup.model.title': 'Choose the default model',
  'app.setup.model.hint': 'New sessions will use this model by default.',
  'app.setup.model.sync': 'Sync models',
  'app.setup.model.syncing': 'Syncing…',
  'app.setup.model.empty': 'No models yet — try "Sync models".',
  'app.setup.model.loadFailed': 'Failed to load the model list: {{message}}',
  'app.setup.model.contextWindow': 'Context {{tokens}}',
  'app.setup.sandbox.title': 'Choose the default sandbox level',
  'app.setup.sandbox.hint':
    'New sessions start at this level; switching to full access asks for confirmation first.',
  'app.setup.finish': 'Start using Infinia',
  'app.setup.finish.saving': 'Saving…',
  'app.setup.finish.failed': 'Failed to save settings: {{message}}',
} as const

export default setupEn
