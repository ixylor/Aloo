import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const DIST = "apps/web/dist";
const gz = (b: Buffer | string) => gzipSync(b, { level: 9 }).length;
const read = (p: string) => readFileSync(join(DIST, p.replace(/^\//, "")));
const assetsOf = (html: string) =>
  [...new Set([...html.matchAll(/<(?:script|link)[^>]+(?:src|href)="(\/[^"]+\.(?:js|css|mjs))"/g)].map((m) => m[1]))];
const staticImportsOf = (js: string) =>
  [...js.matchAll(/(?:^|[;\n}])\s*import\s*(?:[^"'()]*?from\s*)?["'](\/[^"']+|\.\/[^"']+)["']/g)].map((m) => m[1]);

describe("Video and sound tools budget (run after `pnpm build`)", () => {
  for (const page of ["video-to-gif", "trim-audio"]) {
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
          expect(js, asset).not.toMatch(/alloo_media_probe|alloo_media_audio|alloo_media_gif/);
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

  it("the media engine (FFmpeg) is a separate WASM file, loaded only by its worker", () => {
    const files = readdirSync(join(DIST, "wasm")).filter((f) => /^media\.[0-9a-f]{16}\.wasm$/.test(f));
    expect(files).toHaveLength(1);
    const bytes = readFileSync(join(DIST, "wasm", files[0]));
    console.log(`media.wasm: ${(statSync(join(DIST, "wasm", files[0])).size / 1024).toFixed(1)} KB (${(gz(bytes) / 1024).toFixed(1)} KB gzipped)`);
    expect(gz(bytes)).toBeLessThan(2 * 1024 * 1024);
  });
});
