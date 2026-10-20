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
    // Host stays localhost:5173, which the backend checks the Origin against,
    // and whose port names the cookie its token is traded for: never the
    // string shorthand, which sets the backend's own.
    proxy: {
      // The link `serve --token` prints, opened here (:5173 for its :8080):
      // the backend trades the token for its cookie and sends the page back.
      "^/[^?]*\\?(.*&)?token=": { target: backend },
      "/api": { target: backend, ws: true },
      "/docs": { target: backend },
      "/openapi.json": { target: backend },
      "/openapi.yaml": { target: backend },
      "/schemas": { target: backend },
    },
  },
});
