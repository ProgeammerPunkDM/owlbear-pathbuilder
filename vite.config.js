import { defineConfig } from "vite";

// base: "./" — чтобы расширение работало и в корне домена, и в подпапке (GitHub Pages).
export default defineConfig({
  base: "./",
  server: { cors: true },
});
