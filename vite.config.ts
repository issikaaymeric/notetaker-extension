import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  plugins: [react()],
  publicDir: "public",
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        sidepanel: resolve(rootDir, "index.html"),
        popup: resolve(rootDir, "popup.html"),
        background: resolve(rootDir, "src/background.ts"),
        youtube: resolve(rootDir, "src/content/youtube.ts")
      },
      output: {
        entryFileNames: (chunk) => chunk.name === "background" || chunk.name === "youtube"
          ? "assets/[name].js"
          : "assets/[name]-[hash].js",
        chunkFileNames: "assets/chunks/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]"
      }
    }
  }
});