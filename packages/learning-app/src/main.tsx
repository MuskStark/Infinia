import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { LearningApp } from './App.js'
import './styles/tokens.css'
import './styles/base.css'
import './styles/cards.css'

const container = document.getElementById('root')
if (container !== null) {
  createRoot(container).render(
    <StrictMode>
      <LearningApp />
    </StrictMode>,
  )
}
