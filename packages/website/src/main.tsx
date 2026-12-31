// Entry point of the website (specs/website R25): the site configuration and
// the portal session are resolved before the first render, so the page never
// flashes a signed-out header. Nothing is on screen until they arrive.
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import '@infinia/v2-ui/styles.css'
import './styles/tokens-override.css'
import './styles/site.css'

import { App } from './App.js'
import { loadSite } from './lib/site.js'

const container = document.getElementById('root')
if (container === null) throw new Error('#root element missing in index.html')

void (async () => {
  const bootstrap = await loadSite()
  createRoot(container).render(
    <StrictMode>
      <App bootstrap={bootstrap} />
    </StrictMode>,
  )
})()
