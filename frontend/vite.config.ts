import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      'lv-switchgear-sim-core': path.resolve(__dirname, '../sim-core/dist/browser.js')
    }
  },
  optimizeDeps: {
    include: ['lv-switchgear-sim-core']
  },
  build: {
    commonjsOptions: {
      include: [/sim-core[\\/]dist[\\/]/, /node_modules/]
    }
  }
})
