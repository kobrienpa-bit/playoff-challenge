import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './vegas.css'
import App from './App.tsx'

// The Vegas Sportsbook look, and its fonts.
document.documentElement.dataset.theme = 'vegas'
const fonts = document.createElement('link')
fonts.rel = 'stylesheet'
fonts.href = 'https://fonts.googleapis.com/css2?family=Bungee&family=Oswald:wght@400;500;600;700&family=Share+Tech+Mono&family=VT323&family=Yellowtail&family=Caveat:wght@600&display=swap'
document.head.appendChild(fonts)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
