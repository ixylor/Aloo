import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const DIST = "apps/web/dist";
const gz = (b: Buffer | string) => gzipSync(b, { level: 9 }).length;
const read = (p: string) => readFileSync(join(DIST, p.replace(/^\//, "")));
const assetsOf = (html: string) =>
  [...new Set([...html.matchAll(/<(?:script|link)[^>]+(?:src|href)="(\/[^"]+\.(?:js|css|mjs))"/g)].map((m) => m[1]))];
const staticImportsOf = (js: string) =>
  [...js.matchAll(/(?:^|[;\n}])\s*import\s*(?:[^"'()]*?from\s*)?["'](\/[^"']+|\.\/[^"']+)["']/g)].map((m) => m[1]);

describe("Passport photo sheet budget (run after `pnpm build`)", () => {
  it("page: HTML + CSS + JS (incl. static imports) <= 25 KB gzipped before adding a photo, with no WASM", () => {
    const html = read("passport-photo-sheet/index.html").toString();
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
        for (const entry of staticImportsOf(js)) {
          pending.push(entry.startsWith("./") ? asset.replace(/[^/]+$/, "") + entry.slice(2) : entry);
        }
      }
    }
    console.log(`passport-photo-sheet transfer (gzip): ${(total / 1024).toFixed(1)} KB across ${seen.size + 1} files`);
    expect(html).not.toMatch(/\.wasm/);
    expect(total).toBeLessThanOrEqual(25 * 1024);
  });
});
