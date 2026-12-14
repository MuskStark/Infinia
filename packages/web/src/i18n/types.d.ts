// Teaches i18next's t() about our flat translation keys, so a mistyped key is
// a compile error instead of a runtime "key missing" string.
import zh from './locales/zh.js'

declare module 'react-i18next' {
  interface CustomTypeOptions {
    defaultNS: 'translation'
    resources: {
      translation: typeof zh
    }
  }
}

export {}
