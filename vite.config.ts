import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// GitHub Pages serves the app under /<repo>/, so the base path comes from the build environment.
const base = process.env.BASE_PATH || '/'
const version = (process.env.GITHUB_SHA || 'dev').slice(0, 7)

export default defineConfig({
  base,
  define: { __APP_VERSION__: JSON.stringify(version) },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.png', 'apple-touch-icon.png'],
      manifest: {
        name: 'Chunk Reader',
        short_name: 'Chunk Reader',
        description: '英日チャンク対訳を見ながら、行ごとに音声を再生できるリーダー',
        lang: 'ja',
        start_url: base,
        scope: base,
        display: 'standalone',
        background_color: '#131716',
        theme_color: '#1d4a3f',
        icons: [
          { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,svg,ico}'],
        navigateFallback: 'index.html',
      },
    }),
  ],
})
