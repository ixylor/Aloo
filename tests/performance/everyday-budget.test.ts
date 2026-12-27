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
const dynamicImportsOf = (js: string) =>
  [...js.matchAll(/import\(\s*["'](\/[^"']+|\.\/[^"']+)["']\s*\)/g)].map((m) => m[1]);
const resolve = (from: string, entry: string) => entry.startsWith("./") ? from.replace(/[^/]+$/, "") + entry.slice(2) : entry;

/** Everything a page loads before any input: HTML, CSS and JS with its static imports. */
function pageLoad(id: string) {
  const html = read(`${id}/index.html`).toString();
  let total = gz(html);
  const pending = assetsOf(html);
  const seen = new Set<string>();
  const scripts: string[] = [];
  while (pending.length) {
    const asset = pending.shift()!;
    if (seen.has(asset)) continue;
    seen.add(asset);
    const bytes = read(asset);
    total += gz(bytes);
    if (/\.m?js$/.test(asset)) {
      scripts.push(asset);
      for (const entry of staticImportsOf(bytes.toString())) pending.push(resolve(asset, entry));
    }
  }
  return { html, total, files: seen.size + 1, scripts };
}

const ids = ["age-limit", "random-picker", "timer", "exam-countdown", "rate-list", "visiting-cards", "labels", "typing-test", "percentage-calculator", "age-calculator", "unit-converter", "password-generator", "uuid-generator", "qr-code-generator", "barcode-generator", "color-converter", "gst-calculator", "emi-calculator", "marks-percentage", "amount-in-words", "cash-counter", "resume-maker", "marriage-biodata"];

describe("everyday tool page budgets (run after `pnpm build`)", () => {
  for (const id of ids) {
    it(`${id}: HTML + CSS + JS (incl. static imports) <= 25 KB gzipped before input, with no WASM`, () => {
      const { html, total, files, scripts } = pageLoad(id);
      console.log(`${id} transfer (gzip): ${(total / 1024).toFixed(1)} KB across ${files} files`);
      expect(html).not.toMatch(/\.wasm/);
      for (const script of scripts) expect(read(script).toString(), script).not.toMatch(/\.wasm|new Worker/);
      expect(total).toBeLessThanOrEqual(25 * 1024);
    });
  }

  it("qr-code-generator: the QR engine (wasm) is only reached through a dynamic import", () => {
    const { scripts } = pageLoad("qr-code-generator");
    const later = scripts.flatMap((script) => dynamicImportsOf(read(script).toString()).map((entry) => resolve(script, entry)));
    expect(later.length).toBeGreaterThan(0);
    const engineChunks = later.filter((chunk) => /\/wasm\/qr\.[0-9a-f]{16}\.wasm/.test(read(chunk).toString()));
    expect(engineChunks.length, "a lazily loaded chunk names qr.wasm").toBeGreaterThan(0);
    for (const chunk of engineChunks) expect(scripts).not.toContain(chunk);
    const wasm = readdirSync(join(DIST, "wasm")).find((name) => /^qr\.[0-9a-f]{16}\.wasm$/.test(name))!;
    const size = readFileSync(join(DIST, "wasm", wasm)).length;
    console.log(`qr.wasm: ${(size / 1024).toFixed(1)} KB (${(gz(readFileSync(join(DIST, "wasm", wasm))) / 1024).toFixed(1)} KB gzipped)`);
    expect(size).toBeLessThanOrEqual(64 * 1024);
  });
});
