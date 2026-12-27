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

describe("OCR PDF and Image to text budgets (run after `pnpm build`)", () => {
  for (const id of ["ocr-pdf", "image-to-text"]) {
    it(`${id}: HTML + CSS + JS (incl. static imports) <= 25 KB gzipped before input, with no WASM or engine code`, () => {
      const html = read(`${id}/index.html`).toString();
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
          // The engines and their wrappers load only inside the worker, once reading starts.
          expect(js, asset).not.toMatch(/alloo_ocr_|alloo_pdfrender_|alloo_pdfedit_|DecompressionStream/);
          for (const entry of staticImportsOf(js)) {
            pending.push(entry.startsWith("./") ? asset.replace(/[^/]+$/, "") + entry.slice(2) : entry);
          }
        }
      }
      console.log(`${id} transfer (gzip): ${(total / 1024).toFixed(1)} KB across ${seen.size + 1} files`);
      expect(html).not.toMatch(/\.wasm/);
      expect(total).toBeLessThanOrEqual(25 * 1024);
    });
  }

  it("ocr WASM is under 1 MiB gzipped; each language file is served gzipped and under 20 MiB", () => {
    const manifest = JSON.parse(readFileSync("apps/web/src/generated/wasm-manifest.json", "utf8")) as Record<string, string>;
    expect(gz(read(manifest.ocr!))).toBeLessThan(1024 * 1024);
    const models = JSON.parse(readFileSync("apps/web/src/generated/ocr-manifest.json", "utf8")) as
      { languages: Record<string, { url: string; bytes: number }> };
    expect(Object.keys(models.languages).sort()).toEqual(["eng", "hin"]);
    for (const { url, bytes } of Object.values(models.languages)) {
      const file = read(url);
      expect(file.length).toBe(bytes);
      expect(file[0] === 0x1f && file[1] === 0x8b).toBe(true);
      expect(bytes).toBeLessThan(20 * 1024 * 1024);
    }
  });
});
