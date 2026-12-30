import tailwind from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const recorded = mode === 'recorded'
  return {
    base: recorded ? './' : '/',
    publicDir: recorded ? 'public-recorded' : 'public',
    plugins: [react(), tailwind()],
    resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
    server: { port: 5173, proxy: { '/api': { target: env.API_PROXY || 'http://localhost:8000', changeOrigin: false } } },
    build: { outDir: recorded ? 'dist-recorded' : 'dist', chunkSizeWarningLimit: 1200 },
  }
})
