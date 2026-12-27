import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const DIST = "apps/web/dist";
const gz = (b: Buffer | string) => gzipSync(b, { level: 9 }).length;
const read = (p: string) => readFileSync(join(DIST, p.replace(/^\//, "")));
const assetsOf = (html: string) =>
  [...new Set([...html.matchAll(/<(?:script|link)[^>]+(?:src|href)="(\/[^"]+\.(?:js|css|mjs))"/g)].map((m) => m[1]))];
const staticImportsOf = (js: string) =>
  [...js.matchAll(/(?:^|[;\n}])\s*import\s*(?:[^"'()]*?from\s*)?["'](\/[^"']+|\.\/[^"']+)["']/g)].map((m) => m[1]);

describe("PDF password, repair and details tools budget (run after `pnpm build`)", () => {
  for (const page of ["unlock-pdf", "protect-pdf", "repair-pdf", "pdf-remove-details"]) {
    it(`${page}: HTML + CSS + JS (incl. static imports) <= 25 KB gzipped before adding files, with no WASM or engine code`, () => {
      const html = read(`${page}/index.html`).toString();
      let total = gz(html);
      const pending = assetsOf(html);
      const seen = new Set<string>();
      while (pending.length) {
        const asset = pending.shift()!;
        if (seen.has(asset)) continue;
        seen.add(asset);
        const bytes = read(asset);
        total += gz(bytes);
        if (/\.m?js$/.test(asset)) {
          const js = bytes.toString();
          expect(js, asset).not.toMatch(/\.wasm/);
          // The engine wrapper only loads inside the worker, on first use.
          expect(js, asset).not.toMatch(/alloo_pdfedit_open|alloo_pdfedit_write|alloo_pdfedit_unlock|alloo_pdfedit_protect/);
          for (const entry of staticImportsOf(js)) {
            pending.push(entry.startsWith("./") ? asset.replace(/[^/]+$/, "") + entry.slice(2) : entry);
          }
        }
      }
      console.log(`${page} transfer (gzip): ${(total / 1024).toFixed(1)} KB across ${seen.size + 1} files`);
      expect(html).not.toMatch(/\.wasm/);
      expect(total).toBeLessThanOrEqual(25 * 1024);
    });
  }
});
