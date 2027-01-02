import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  const fallbackMapsKey =
    env.VITE_GOOGLE_MAPS_API_KEY ||
    env.GOOGLE_MAPS_API_KEY ||
    process.env.VITE_GOOGLE_MAPS_API_KEY ||
    process.env.GOOGLE_MAPS_API_KEY ||
    '';
  const apiProxy = env.API_PROXY_TARGET ? { '/api': env.API_PROXY_TARGET } : undefined;

  return {
    plugins: [
      {
        name: 'disable-hmr-ws-client',
        apply: 'serve',
        transform(code, id) {
          if (id.includes('/vite/dist/client/client.mjs')) {
            return code
              .replace(
                'async connect(handlers) {',
                'async connect() { return; }, async _unusedConnect(handlers) {'
              )
              .replace(
                'await wsTransport.disconnect();',
                'return;'
              )
              .replace(
                'wsTransport.send(data);',
                'return;'
              );
          }
          return null;
        },
      },
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['apple-touch-icon.png', 'pwa-192x192.png', 'pwa-512x512.png', 'pwa-maskable-512x512.png'],
        manifest: {
          id: '/',
          name: 'FVV GIS',
          short_name: 'FVV GIS',
          description: 'O‘zbekiston infratuzilma va favqulodda xizmatlar GIS reyestri.',
          theme_color: '#0b1220',
          background_color: '#0b1220',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,ttf,jpg,woff,woff2}', 'assets/aistudio/image_d51bcb50.png'],
          globIgnores: ['assets/aistudio/!(image_d51bcb50).png'],
          navigateFallbackDenylist: [/^\/api\//, /^\/tiles\//],
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: { maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: { maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
          ],
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
    ],
    resolve: {
      dedupe: ['react', 'react-dom'],
    },
    optimizeDeps: {
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        '@vis.gl/react-google-maps',
        'lucide-react',
        'maplibre-gl',
      ],
    },
    define: {
      __GMP_FALLBACK_KEY__: JSON.stringify(fallbackMapsKey),
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      hmr: false,
      ...(apiProxy ? { proxy: apiProxy } : {}),
    },
    ...(apiProxy ? { preview: { proxy: apiProxy } } : {}),
  };
});
