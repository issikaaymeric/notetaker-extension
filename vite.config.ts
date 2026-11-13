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
        offscreen: resolve(rootDir, "offscreen.html"),
        background: resolve(rootDir, "src/background.ts"),
        youtube: resolve(rootDir, "src/content/youtube.ts")
      },
      output: {
        entryFileNames: (chunk) => ["background", "youtube"].includes(chunk.name)
          ? "assets/[name].js"
          : "assets/[name]-[hash].js",
        chunkFileNames: "assets/chunks/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]"
      }
    }
  }
});
