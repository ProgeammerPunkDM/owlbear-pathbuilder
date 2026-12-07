import { defineConfig } from "vite";
import { resolve } from "node:path";

// base: "./" — пути к скриптам внутри html относительные, работают в подпапке GitHub Pages.
export default defineConfig({
  base: "./",
  server: { cors: true },
  build: {
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, "index.html"),
        background: resolve(import.meta.dirname, "background.html"),
      },
    },
  },
});
