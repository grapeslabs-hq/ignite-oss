import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Libraries change far less often than app code: give them their own long-cached files,
// so an app update only re-downloads the (small) app chunk.
const vendor = (id: string) => {
  if (!id.includes('node_modules')) return undefined
  if (/[\\/](recharts|d3-[^\\/]+|victory-vendor|internmap|decimal\.js-light|es-toolkit|immer|reselect|@reduxjs|react-redux|redux|eventemitter3|tiny-invariant)[\\/]/.test(id)) return 'vendor-charts'
  if (/[\\/](motion|framer-motion|motion-dom|motion-utils)[\\/]/.test(id)) return 'vendor-motion'
  if (/[\\/](react|react-dom|scheduler|use-sync-external-store)[\\/]/.test(id)) return 'vendor-react'
  return undefined
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // changeOrigin off: the server compares a write's Origin with the Host it was asked for
  server: { proxy: { '/api': { target: `http://127.0.0.1:${process.env.PORT || 3002}`, changeOrigin: false } } },
  build: {
    chunkSizeWarningLimit: 700,
    // error.html: the page for an unknown address or a server error, guide.html: the /guide page (server/index.js), in the app's look.
    rollupOptions: { input: { main: 'index.html', error: 'error.html', guide: 'guide.html' }, output: { manualChunks: vendor } },
  },
})
