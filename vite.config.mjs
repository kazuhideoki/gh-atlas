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
    warmup: {
      clientFiles: ["./src/main.jsx"],
    },
  },
  plugins: [
    react(),
    {
      name: "atlas-content-policy",
      apply: "build",
      transformIndexHtml: (html) =>
        html.replace(
          "<!-- atlas-content-policy -->",
          `<meta http-equiv="Content-Security-Policy" content="${contentPolicy}" />`,
        ),
    },
  ],
});
