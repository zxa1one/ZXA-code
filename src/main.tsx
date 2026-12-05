import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/tokens.css'
import './styles/global.css'
import App from './App'

if (window.zcode?.isElectron) {
  document.documentElement.classList.add('is-electron')
  document.documentElement.dataset.platform = window.zcode.platform
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)