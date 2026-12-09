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
    rolldownOptions: {
      output: {
        // React를 따로 두지 않으면 그래프 묶음에 함께 들어가 첫 화면이 그래프 라이브러리까지 내려받습니다.
        advancedChunks: {
          groups: [
            { name: 'react', test: /node_modules[\\/](react|react-dom|react-is|scheduler|use-sync-external-store)[\\/]/, priority: 30 },
            { name: 'charts', test: /node_modules[\\/](recharts|d3-[^\\/]+|victory-vendor|react-redux|@reduxjs|redux|reselect|immer|es-toolkit|decimal\.js-light|eventemitter3|tiny-invariant)[\\/]/, priority: 20 },
            { name: 'supabase', test: /node_modules[\\/]@supabase[\\/]/, priority: 10 },
          ],
        },
      },
    },
  },
  test: {
    include: ['src/**/*.test.ts', 'server/**/*.test.ts'],
    environment: 'node',
  },
} as never);
