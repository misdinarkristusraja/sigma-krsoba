import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

const PREVIEW_SUPABASE_URL = 'https://joulumjfayvltaagjzeu.supabase.co';

const config = {
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  plugins: [react()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'react-vendor', test: /node_modules[\\/](react|react-dom|react-router-dom)[\\/]/ },
            { name: 'supabase-vendor', test: /node_modules[\\/]@supabase[\\/]/ },
            { name: 'chart-vendor', test: /node_modules[\\/]recharts[\\/]/ },
            { name: 'export-vendor', test: /node_modules[\\/](html-to-image|jspdf|qrcode)[\\/]/ },
          ],
        },
      },
    },
    chunkSizeWarningLimit: 600,
  },
};

export default defineConfig(({ command, mode }) => {
  const isPreview = process.env.VERCEL_ENV === 'preview' || process.env.VERCEL_GIT_COMMIT_REF === 'preview';
  if (command === 'build' && isPreview) {
    const env = loadEnv(mode, process.cwd(), 'VITE_');
    if (env.VITE_SUPABASE_URL?.replace(/\/$/, '') !== PREVIEW_SUPABASE_URL || !env.VITE_SUPABASE_ANON_KEY) {
      throw new Error('Vercel Preview requires VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY for sigmakr-preview.');
    }
  }
  return config;
});
