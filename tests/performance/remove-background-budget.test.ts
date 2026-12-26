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

describe("Remove image background budget (run after `pnpm build`)", () => {
  it("page: HTML + CSS + JS (incl. static imports) <= 25 KB gzipped before adding a photo, with no WASM or engine code", () => {
    const html = read("remove-background/index.html").toString();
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
        expect(js, asset).not.toMatch(/alloo_mask_plain|alloo_mask_guided/);
        for (const entry of staticImportsOf(js)) {
          pending.push(entry.startsWith("./") ? asset.replace(/[^/]+$/, "") + entry.slice(2) : entry);
        }
      }
    }
    console.log(`remove-background transfer (gzip): ${(total / 1024).toFixed(1)} KB across ${seen.size + 1} files`);
    expect(html).not.toMatch(/\.wasm/);
    expect(total).toBeLessThanOrEqual(25 * 1024);
  });

  it("the mask engine is a separate, small WASM file", () => {
    const files = readdirSync(join(DIST, "wasm")).filter((f) => /^mask\.[0-9a-f]{16}\.wasm$/.test(f));
    expect(files).toHaveLength(1);
    const bytes = readFileSync(join(DIST, "wasm", files[0]));
    console.log(`mask.wasm: ${(statSync(join(DIST, "wasm", files[0])).size / 1024).toFixed(1)} KB (${(gz(bytes) / 1024).toFixed(1)} KB gzipped)`);
    expect(gz(bytes)).toBeLessThan(64 * 1024);
  });

  it("the person finder (model and runtime) loads nothing with the page", () => {
    const html = read("remove-background/index.html").toString();
    for (const asset of assetsOf(html)) {
      expect(asset).not.toMatch(/^\/models\//);
      const js = read(asset).toString();
      expect(js, asset).not.toMatch(/InferenceSession|onnxruntime|\.onnx/);
    }
    expect(html).not.toMatch(/<(?:script|link)[^>]+\/models\//);
    const files = readdirSync(join(DIST, "models"));
    for (const file of files) expect(statSync(join(DIST, "models", file)).size, file).toBeLessThanOrEqual(20 * 1024 * 1024);
    console.log(`person finder files: ${files.map((f) => `${f} ${(statSync(join(DIST, "models", f)).size / 1048576).toFixed(1)} MiB`).join(", ")}`);
  });
});
