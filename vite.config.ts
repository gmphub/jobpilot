import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const base = '/jobpilot/';

export default defineConfig({
  base,
  // The font data can be cached across releases. Keep each script within
  // the existing offline cache limit, including on an app update.
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [{ name: 'lato', test: /\/src\/lib\/fonts\/lato(?:Regular|Bold)\.ts$/ }]
        }
      }
    }
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['Lato-OFL.txt', 'favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'GMP JobPilot',
        short_name: 'JobPilot',
        description:
          'Local-first job search desk with optional private Google/Firebase workspace sync for remote Learning Experience Design and Instructional Design roles.',
        theme_color: '#14110F',
        background_color: '#F6F2EA',
        display: 'standalone',
        orientation: 'any',
        start_url: base,
        scope: base,
        icons: [
          {
            src: 'pwa-192.png',
            sizes: '192x192',
            type: 'image/png'
          },
          {
            src: 'pwa-512.png',
            sizes: '512x512',
            type: 'image/png'
          },
          {
            src: 'pwa-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable'
          }
        ]
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        // The updater and feed are independent deployed files, including versioned URLs.
        navigateFallbackDenylist: [/^\/jobpilot\/(?:JobPilot-Autoload\.html|JobPilot\.zip|jobpilot-extension\.json|automation\/[^/]+\.json)(?:\?|$)/, /^\/jobpilot\/(?:about|privacy)\.html(?:\?|$)/],
        // The persisted workspace supports offline reading. A cached relay or
        // job API response must never turn a failed scan into a new success.
        navigateFallback: `${base}index.html`
      }
    })
  ],
  server: {
    port: 3000,
    host: '0.0.0.0'
  }
});
