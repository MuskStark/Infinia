import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { MailApp } from './App.js'
import './styles/tokens.css'
import './styles/base.css'
import './styles/cards.css'
import './styles/panels.css'
import './styles/editor.css'
import './styles/popover.css'
import './styles/responsive.css'

const container = document.getElementById('root')
if (container !== null) {
  createRoot(container).render(
    <StrictMode>
      <MailApp />
    </StrictMode>,
  )
}
