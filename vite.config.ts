import { defineConfig } from "vite";

export default defineConfig({
  // Relative base so the built site works from any static host or subfolder
  // (GitHub Pages, Netlify, a plain file server...).
  base: "./",
  server: { port: 5173, open: true },
  // The optional neural mood model (Transformers.js) is lazy-loaded in its own chunk.
  build: { chunkSizeWarningLimit: 800 },
});
