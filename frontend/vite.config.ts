import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import path from 'path'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
   plugins: [
      react(),
      tailwindcss(),
      // Installable app (plan: docs/plans/holidays-packing-pwa.md, phase 3). Off in `vite dev`.
      VitePWA({
         strategies: 'injectManifest',
         srcDir: 'src',
         filename: 'sw.ts',
         registerType: 'prompt', // a new version waits for "Reload" (UpdatePrompt)
         injectRegister: false, // registered by UpdatePrompt
         injectManifest: {
            globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
            // The build fails if a file exceeds this, so the app shell is never cached without its
            // script. Pages are split into chunks (main.tsx); the largest file is ~0.8 MB.
            maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
         },
         manifest: {
            name: 'Hearth',
            short_name: 'Hearth',
            description: 'Chores, calendar, shopping and recipes for your household.',
            id: '/',
            start_url: '/',
            scope: '/',
            display: 'standalone',
            // Dark is the default theme (main.tsx); the page sets its own theme-color per theme.
            theme_color: '#171F1C',
            background_color: '#171F1C',
            icons: [
               { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' },
               { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png' },
               { src: '/maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
            ],
         },
         devOptions: { enabled: false },
      }),
   ],
   resolve: {
      alias: {
         '@': path.resolve(__dirname, './src'),
      },
   },
   server: {
      host: '0.0.0.0',
      proxy: {
         // Everything the browser needs from the backend goes through this
         // origin, so cookies stay first-party and no CORS is involved.
         '/api': {
            target: 'http://backend:3000',
            changeOrigin: true,
         },
         '/uploads': {
            target: 'http://backend:3000',
            changeOrigin: true,
         },
         '/socket.io': {
            target: 'http://backend:3000',
            changeOrigin: true,
            ws: true,
         },
      },
   },
})
