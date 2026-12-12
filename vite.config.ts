import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";

const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
  build: {
    target: "es2022",
    rollupOptions: {
      output: {
        manualChunks: {
          syntax: ["lowlight", "highlight.js/lib/core", ...["javascript", "typescript", "rust", "python",
            "css", "xml", "sql", "bash", "json"].map(name => "highlight.js/lib/languages/" + name)],
          react: ["react", "react-dom/client"],
          prosemirror: ["@tiptap/pm/state", "@tiptap/pm/view", "@tiptap/pm/model", "@tiptap/pm/transform"],
        },
      },
    },
  },
});
