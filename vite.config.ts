import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';

export default defineConfig(({ command }) => {
  if (command === 'build' && process.env.VERCEL_ENV === 'production') {
    const value = process.env.VITE_API_URL ?? '';
    const url = URL.canParse(value) ? new URL(value) : null;
    if (!url || url.origin !== value.replace(/\/$/, '') || url.protocol !== 'https:' ||
        /^(?:localhost\.?|127\.|0\.|\[)/i.test(url.hostname)) {
      throw new Error('Set VITE_API_URL to the public HTTPS API origin for the Vercel production build.');
    }
  }
  return {
    plugins: [react(), tailwind()],
    server: { proxy: { '/api': 'http://127.0.0.1:3001' } },
  };
});
