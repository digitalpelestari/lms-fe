import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      // PDF dilewatkan lewat domain sendiri agar tidak terkena CORS.
      // Untuk produksi, aturan yang sama ada di vercel.json
      '/materi-pdf': {
        target: 'https://api.pelestari.id',
        changeOrigin: true,
        followRedirects: true,
        rewrite: path => path.replace(/^\/materi-pdf/, '/api/materials/stream'),
      },
    },
  },
})
