import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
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
});
