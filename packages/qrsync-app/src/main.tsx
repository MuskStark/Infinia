import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Root } from './App.js'
import './styles/tokens.css'
import './styles/base.css'
import './styles/panels.css'

const container = document.getElementById('root')
if (container !== null) {
  createRoot(container).render(
    <StrictMode>
      <Root />
    </StrictMode>,
  )
}
