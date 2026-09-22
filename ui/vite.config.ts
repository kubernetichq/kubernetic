import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The backend `pnpm dev` proxies to: `make run` serves it here.
const backend = process.env.IDP_BACKEND ?? "http://127.0.0.1:8080";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "./src") },
  },
  server: {
    // Host stays localhost:5173, which the backend checks the Origin against.
    proxy: {
      "/api": { target: backend, ws: true },
      "/docs": backend,
      "/openapi.json": backend,
      "/openapi.yaml": backend,
      "/schemas": backend,
    },
  },
});
