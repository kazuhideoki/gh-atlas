import { defineConfig } from "vite";
import { contentPolicy } from "./worker/content-policy.js";
import react from "@vitejs/plugin-react";

export default defineConfig({
  build: {
    outDir: "dist/client",
  },
  optimizeDeps: {
    include: ["react", "react-dom/client"],
  },
  server: {
    host: "0.0.0.0",
    allowedHosts: ["terminal.local"],
    warmup: {
      clientFiles: ["./src/main.jsx"],
    },
  },
  plugins: [
    react(),
    {
      name: "atlas-content-policy",
      transformIndexHtml: (html) =>
        html.replace("__ATLAS_CONTENT_POLICY__", contentPolicy),
    },
  ],
});
