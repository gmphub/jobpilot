import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const base = '/jobpilot/';

export default defineConfig({
  base,
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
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
        navigateFallbackDenylist: [/^\/jobpilot\/(?:JobPilot-Autoload\.html|JobPilot\.zip|jobpilot-extension\.json|automation\/jobs\.json)(?:\?|$)/, /^\/jobpilot\/(?:about|privacy)\.html(?:\?|$)/],
        navigateFallback: `${base}index.html`,
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/(remotive\.com|jobicy\.com|www\.arbeitnow\.com)\/.*/i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'job-api-cache',
              networkTimeoutSeconds: 8,
              expiration: { maxEntries: 60, maxAgeSeconds: 60 * 60 * 24 }
            }
          },
          {
            urlPattern: /\/api\/relay\/(himalayas|elearning-industry)/i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'relay-job-cache',
              networkTimeoutSeconds: 12,
              expiration: { maxEntries: 8, maxAgeSeconds: 60 * 60 }
            }
          }
        ]
      }
    })
  ],
  server: {
    port: 3000,
    host: '0.0.0.0'
  }
});
