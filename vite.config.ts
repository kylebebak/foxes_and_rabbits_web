import { defineConfig } from "vite";

import { cloudflare } from "@cloudflare/vite-plugin";

// Cross-origin isolation enables SharedArrayBuffer, which the multi-threaded force phase needs.
const isolationHeaders = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

export default defineConfig({
  server: { headers: isolationHeaders },
  preview: { headers: isolationHeaders },
  worker: { format: "es" },
  plugins: [cloudflare()]
});
