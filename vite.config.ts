import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';

// Vite runs as middleware inside the Express server (see server/dev.js), so
// there is no dev server config and no proxy here.
export default defineConfig({
  plugins: [react(), tailwind()],
});
