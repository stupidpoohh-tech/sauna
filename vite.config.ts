import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath, URL } from 'node:url';
import { addressApiPlugin } from './server/vitePlugin';

const backendBuildReport: Plugin = {
  name: 'backend-build-report',
  apply: 'build',
  configResolved({ env, logger }) {
    const required = ['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY'];
    const missing = required.filter((name) => !String(env[name] ?? '').trim());
    const localAllowed = String(env.VITE_ENABLE_LOCAL_MODE ?? '').trim() !== 'false';
    logger.info('[sauna] Supabase: ' + (missing.length ? 'missing ' + missing.join(', ') : 'configured') + '. Local mode allowed: ' + localAllowed);
    if (missing.length && !localAllowed) {
      throw new Error('Supabase configuration missing: ' + missing.join(', '));
    }
  },
};

export default defineConfig({
  plugins: [react(), tailwindcss(), backendBuildReport, addressApiPlugin()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes('node_modules/recharts') || id.includes('node_modules/d3-')) return 'charts';
          if (id.includes('node_modules/@supabase')) return 'supabase';
          return undefined;
        },
      },
    },
  },
  test: {
    include: ['src/**/*.test.ts', 'server/**/*.test.ts'],
    environment: 'node',
  },
} as never);
