import { defineConfig } from "vite";

export default defineConfig({
  build: {
    ssr: "server/http/server.ts",
    outDir: "dist/server",
    emptyOutDir: false,
    copyPublicDir: false,
    rollupOptions: {
      output: {
        entryFileNames: "index.js",
      },
    },
  },
});
