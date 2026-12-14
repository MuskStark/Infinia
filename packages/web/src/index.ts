// Public surface of @infinia/v2-web (card F0.7). The web package is the
// application; this entry exists so the workspace skeleton contract
// (R0.5: exports types from dist) and the desktop shell can reference the
// app composition without reaching into internal paths.
export { App } from './app/App.js'
export { createAppRouter, createTestRouter, routes } from './app/router.js'
export {
  changeAppLanguage,
  DEFAULT_LANGUAGE,
  initI18n,
  LANGUAGE_STORAGE_KEY,
  SUPPORTED_LANGUAGES,
  type AppLanguage,
} from './i18n/index.js'
export { PlatformProvider, usePlatform } from './platform/PlatformProvider.js'
export { applyTheme, initTheme, THEME_STORAGE_KEY, useThemeStore, type ThemeName } from './state/theme.js'
