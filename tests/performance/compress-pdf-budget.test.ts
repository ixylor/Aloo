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

describe("Compress PDF budget (run after `pnpm build`)", () => {
  it("compress-pdf: HTML + CSS + JS (incl. static imports) <= 25 KB gzipped before adding a file, with no WASM or engine code", () => {
    const html = read("compress-pdf/index.html").toString();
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
        // The engines and the size search only load inside the worker, on first use.
        expect(js, asset).not.toMatch(/alloo_pdfedit_compress_open|alloo_jpeg_encode|qualityLadder/);
        for (const entry of staticImportsOf(js)) {
          pending.push(entry.startsWith("./") ? asset.replace(/[^/]+$/, "") + entry.slice(2) : entry);
        }
      }
    }
    console.log(`compress-pdf transfer (gzip): ${(total / 1024).toFixed(1)} KB across ${seen.size + 1} files`);
    expect(html).not.toMatch(/\.wasm/);
    expect(total).toBeLessThanOrEqual(25 * 1024);
  });
});
