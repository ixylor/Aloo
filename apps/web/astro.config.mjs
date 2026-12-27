import { defineConfig } from "astro/config";
import sitemap from "@astrojs/sitemap";
import ownHashes from "./own-hashes.mjs";

const site = "https://alloo.app";

export default defineConfig({
  site,
  output: "static",
  compressHTML: true,
  build: { inlineStylesheets: "always" },
  vite: { worker: { format: "es" } },
  integrations: [sitemap(), ownHashes()],
  security: {
    csp: {
      directives: [
        "default-src 'self'", "img-src 'self' blob: data:", "worker-src 'self' blob:",
        "connect-src 'self'", "base-uri 'none'", "form-action 'none'",
      ],
      scriptDirective: { resources: ["'self'", "'wasm-unsafe-eval'"] },
      styleDirective: { resources: ["'self'", "'unsafe-inline'"] },
    },
  },
});
