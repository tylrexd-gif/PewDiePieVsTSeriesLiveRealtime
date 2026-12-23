import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const dataServer = `http://localhost:${process.env.DATA_PORT || 8081}`   // set by scripts/dev.mjs

export default defineConfig({
  plugins: [react()],
  base: '/',   // absolute: the app is served under nested URLs (/live/superbowl), where ./assets would 404
  build: {
    emptyOutDir: false,
  },
  server: {
    port: 5173,
    proxy: {
      '/data':  dataServer,
      '/api':   dataServer,
      '/ping':  dataServer,
      '/music': dataServer,
    },
  },
})
