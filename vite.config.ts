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
        manualChunks(id) {
          if (id.includes("commonjsHelpers")) {
            return "react";
          }
          if (
            id.includes("node_modules/react/") ||
            id.includes("node_modules/react-dom/") ||
            id.includes("node_modules/.pnpm/react@") ||
            id.includes("node_modules/.pnpm/react-dom@")
          ) {
            return "react";
          }
          if (
            id.includes("@tiptap/pm/") ||
            id.includes("@tiptap/core/") ||
            id.includes("@tiptap/extension-code-block/") ||
            id.includes("prosemirror-")
          ) {
            return "prosemirror";
          }
          if (id.includes("highlight.js/") || id.includes("lowlight/")) {
            return "syntax";
          }
        },
      },
    },
  },
});
