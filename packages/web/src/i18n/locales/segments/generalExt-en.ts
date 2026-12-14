// General-page wiring strings (the Startup/Network/Runtime/Agent/Developer
// cards, specs/web R86 〔2026-12-13 补〕) — split from the base bundle so
// every locale file stays under the 500-line rule; locales/en.ts merges this
// into the default export.
const generalExtEn = {
  'app.settings.general.desktopOnly': 'Desktop only',
  'app.settings.general.tray.required': 'Requires the tray icon to be shown',
  'app.settings.general.launch.totrayHint': 'Takes effect on the next app start.',
  'app.settings.general.proxy.hint':
    'In-app web requests follow it immediately; model traffic goes through the backend and picks the proxy up after an app restart.',
  'app.settings.general.proxy.server': 'Proxy server',
  'app.settings.general.proxy.testOk': 'Connected (HTTP {{status}})',
  'app.settings.general.proxy.testFailed': 'Connection failed {{message}}',
  'app.settings.general.hardwareAccelerationHint': 'Takes effect after restart.',
  'app.settings.general.power.preventSleepTip': 'Keeps the system awake while a turn runs.',
  'app.settings.general.agent.languageCustomOption': 'Custom…',
  'app.settings.general.developer.devtools': 'Open developer tools',
  'app.settings.general.developer.devtoolsOpen': 'Open',
  'app.settings.general.developer.devtoolsBrowser': "Use your browser's built-in developer tools.",
}

export default generalExtEn
