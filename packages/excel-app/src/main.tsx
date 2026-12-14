import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Root } from './App.js'
import './styles/tokens.css'
import './styles/base.css'
import './styles/steps.css'
import './styles/table.css'
import './styles/popover.css'
import './styles/responsive.css'

const container = document.getElementById('root')
if (container !== null) {
  createRoot(container).render(
    <StrictMode>
      <Root />
    </StrictMode>,
  )
}
