import { defineConfig } from 'vite'

export default defineConfig({
  build: { outDir: 'dist', chunkSizeWarningLimit: 2000 },
  // Under utvikling sendes /api til `wrangler dev` på port 8787
  server: { proxy: { '/api': 'http://localhost:8787' } },
})
