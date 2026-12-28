import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  const fallbackMapsKey =
    env.VITE_GOOGLE_MAPS_API_KEY ||
    env.GOOGLE_MAPS_API_KEY ||
    process.env.VITE_GOOGLE_MAPS_API_KEY ||
    process.env.GOOGLE_MAPS_API_KEY ||
    '';
  const apiProxy = { '/api': env.API_PROXY_TARGET || 'http://127.0.0.1:8000' };

  return {
    plugins: [react(), tailwindcss()],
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
      proxy: apiProxy,
    },
    preview: { proxy: apiProxy },
  };
});
