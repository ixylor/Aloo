import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { signalUrl } from "../../apps/web/src/lib/send-files";

const DIST = "apps/web/dist";
const gz = (b: Buffer | string) => gzipSync(b, { level: 9 }).length;
const read = (p: string) => readFileSync(join(DIST, p.replace(/^\//, "")));
const assetsOf = (html: string) =>
  [...new Set([...html.matchAll(/<(?:script|link)[^>]+(?:src|href)="(\/[^"]+\.(?:js|css|mjs))"/g)].map((m) => m[1]))];
const staticImportsOf = (js: string) =>
  [...js.matchAll(/(?:^|[;\n}])\s*import\s*(?:[^"'()]*?from\s*)?["'](\/[^"']+|\.\/[^"']+)["']/g)].map((m) => m[1]);

describe("send files page budget (run after `pnpm build`)", () => {
  it("HTML + CSS + JS (incl. static imports) <= 25 KB gzipped before adding a file, with no WASM", () => {
    const html = read("send-files/index.html").toString();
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
        expect(bytes.toString(), asset).not.toMatch(/\.wasm/);
        for (const entry of staticImportsOf(bytes.toString())) {
          pending.push(entry.startsWith("./") ? asset.replace(/[^/]+$/, "") + entry.slice(2) : entry);
        }
      }
    }
    console.log(`send-files transfer (gzip): ${(total / 1024).toFixed(1)} KB across ${seen.size + 1} files`);
    expect(html).not.toMatch(/\.wasm/);
    expect(total).toBeLessThanOrEqual(25 * 1024);
  });
});

describe("send files page connects only where it must", () => {
  it("allows the pairing server in this page's CSP, and in no other page's", () => {
    const csp = (page: string) => /http-equiv="content-security-policy" content="([^"]+)"/i.exec(read(page).toString())?.[1] ?? "";
    const connect = (page: string) => /connect-src ([^;]+)/.exec(csp(page))?.[1] ?? "";
    const server = signalUrl(process.env.PUBLIC_SIGNAL_URL, "alloo.app");
    const allowed = connect("send-files/index.html").split(" ");
    expect(allowed).toContain("'self'");
    expect(allowed).toContain(server);
    expect(allowed).toContain(server.replace(/^http/, "ws"));
    expect(connect("checksum/index.html")).toBe("'self'");
    expect(connect("index.html")).toBe("'self'");
  });
});
