import { cloudflare } from '@cloudflare/vite-plugin';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  publicDir: 'web/public',
  plugins: [
    react(),
    // Workers AI and Vectorize only exist on Cloudflare. `npm run dev` runs fully offline
    // (AI_MODE=mock in .dev.vars); `npm run dev:remote` uses the real ones (needs `wrangler login`).
    cloudflare({ remoteBindings: process.env.CF_REMOTE === '1' }),
  ],
});
