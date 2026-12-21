// Entry point: resolve the host bootstrap (F7.1 — the desktop bridge channel
// when `window.infiniaDesktop` is present, the `window.__INFINIA__` injection
// otherwise; the desktop Platform is registered during the resolve), then
// initialise i18n, the theme, the accent colour, the zoom factor, the font
// scale and the chat preferences (R151) before the first render so the first
// paint is already in the user's language and appearance.
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './app/App.js'
import { resolveHostBootstrap } from './app/host.js'
import { attachUpdatePushFromBridge } from './desktop/updatePush.js'
import { getDesktopBridge, reportMissingBridgeMethods } from './platform/desktopBridge.js'
import { initI18n } from './i18n/index.js'
import { initAccentColor } from './state/accentColor.js'
import { initChatPrefs } from './state/chatPrefs.js'
import { initFontScale } from './state/fontScale.js'
import { initTheme } from './state/theme.js'
import { initZoom } from './state/zoom.js'

import '@infinia/v2-ui/styles.css'
// KaTeX styles for the 数学公式 card's renderer (R151 ②) — the vendored
// markdown composite bundles the plugin, its stylesheet ships with katex.
import 'katex/dist/katex.min.css'
import './styles/app-viewport.css'
import './styles/chat-prefs.css'
import './styles/font-scale.css'
import './styles/scrollbar.css'
import './styles/workflow-canvas.css'

const container = document.getElementById('root')
if (container === null) throw new Error('#root element missing from index.html')

const bootstrap = await resolveHostBootstrap()

// F7.3: attach the host's `platform:updateState` push to the shared store so
// the update panel and the nav rail's red dot see the desktop updater live.
// R27 (card R7.1): a stale preload may lack host extras — one console.error
// names the gap (it logs only when something is missing) instead of the
// silent whole-platform fallback that shipped the overlap regression.
const bridge = getDesktopBridge()
if (bridge !== null) {
  reportMissingBridgeMethods(bridge)
  attachUpdatePushFromBridge(bridge)
}

await initI18n()
initTheme()
initAccentColor()
initZoom()
initFontScale()
initChatPrefs()

createRoot(container).render(
  <StrictMode>
    <App bootstrap={bootstrap} platform={undefined} />
  </StrictMode>,
)
