import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [
    react(),
    // Draws the home screen app icons into public/icons before each build (scripts/icons.mjs).
    { name: 'app-icons', apply: 'build', async buildStart() { await import('./scripts/icons.mjs') } },
  ],
})
