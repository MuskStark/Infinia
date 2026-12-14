// Web search settings strings (specs/settings R34, specs/web R149) — split
// from the base bundle so every locale file stays under the 500-line rule;
// locales/en.ts merges this into the default export.
const webSearchEn = {
  'app.settings.webSearch.description': 'Configure a SearXNG instance as the web search source (open source, no API key). Once configured, the assistant’s search-web tool can search the web.',
  'app.settings.webSearch.baseUrl': 'SearXNG URL',
  'app.settings.webSearch.baseUrlPlaceholder': 'http://searx.lan:8080',
  'app.settings.webSearch.enabled': 'Enable web search',
  'app.settings.webSearch.saved': 'Web search settings saved.',
  'app.settings.webSearch.saveFailed': 'Saving the web search settings failed.',
  'app.settings.webSearch.restartHint': 'URL changes apply after restarting the app; the enable toggle applies immediately.',
  'app.chat.webSearch.label': 'Web search',
  'app.chat.webSearch.on': 'Web search enabled',
  'app.chat.webSearch.off': 'Web search disabled',
  'app.chat.webSearch.unconfigured': 'Web search is not configured (Settings → Web search)',
  'app.chat.webSearch.toggleFailed': 'Saving the web search toggle failed.',
}

export default webSearchEn
