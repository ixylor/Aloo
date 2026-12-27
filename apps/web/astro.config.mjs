import { writeFile } from "node:fs/promises";
import { defineConfig } from "astro/config";
import sitemap from "@astrojs/sitemap";
import ownHashes from "./own-hashes.mjs";

// The site's own address, used in links for search engines and shared previews.
const site = process.env.PUBLIC_SITE_URL || "https://alloo.app";

// Pages that are not tools. src/pages holds one file per tool and nothing else.
const infoPages = {
  name: "alloo-info-pages",
  hooks: {
    "astro:config:setup"({ injectRoute }) {
      injectRoute({ pattern: "/privacy", entrypoint: "./src/info/Privacy.astro" });
      injectRoute({ pattern: "/licences", entrypoint: "./src/info/Licences.astro" });
    },
    async "astro:build:done"({ dir }) {
      await writeFile(new URL("robots.txt", dir), `User-agent: *\nAllow: /\n\nSitemap: ${new URL("/sitemap-index.xml", site).href}\n`);
    },
  },
};

export default defineConfig({
  site,
  output: "static",
  compressHTML: true,
  build: { inlineStylesheets: "always" },
  vite: { worker: { format: "es" } },
  integrations: [infoPages, sitemap(), ownHashes()],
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
