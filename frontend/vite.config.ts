import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react-swc'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    // Installable only (DECISIONS 090): no offline report data or drafting,
    // just a home-screen icon that opens straight into the app, full-screen,
    // for field reporters who only carry a phone. autoUpdate activates a new
    // deploy's service worker on the next load with no "refresh?" prompt to
    // interrupt someone mid-report.
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.png', 'apple-touch-icon.png', 'robots.txt'],
      manifest: {
        name: 'Coloplus Remote Monitoring',
        short_name: 'Coloplus',
        description: 'Remote monitoring portal for Coloplus power services.',
        theme_color: '#0d9488',
        background_color: '#ffffff',
        display: 'standalone',
        start_url: '/',
        scope: '/',
        icons: [
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        ],
      },
    }),
  ],
})
