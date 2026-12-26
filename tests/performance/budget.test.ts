import { describe, it, expect } from "vitest";
import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { availableTools } from "../../packages/tool-registry/src/index";

const DIST = "apps/web/dist";
const gz = (b: Buffer | string) => gzipSync(b, { level: 9 }).length;
const read = (p: string) => readFileSync(join(DIST, p.replace(/^\//, "")));

function assetsOf(html: string) {
  const out = new Set<string>();
  for (const m of html.matchAll(/<(?:script|link)[^>]+(?:src|href)="(\/[^"]+\.(?:js|css|mjs))"/g)) out.add(m[1]);
  return [...out];
}
function staticImportsOf(js: string) {
  return [...js.matchAll(/(?:^|[;\n}])\s*import\s*(?:[^"'()]*?from\s*)?["'](\/[^"']+|\.\/[^"']+)["']/g)].map((m) => m[1]);
}

describe("performance budgets (run after `pnpm build`)", () => {
  it("dist exists", () => expect(existsSync(join(DIST, "index.html"))).toBe(true));

  it("homepage: HTML + CSS + JS (incl. static imports) <= 15 KB gzipped", () => {
    const html = read("index.html").toString();
    let total = gz(html);
    const seen = new Set<string>();
    const queue = assetsOf(html);
    while (queue.length) {
      const a = queue.shift()!;
      if (seen.has(a)) continue; seen.add(a);
      const buf = read(a); total += gz(buf);
      if (a.endsWith(".js") || a.endsWith(".mjs")) {
        for (const i of staticImportsOf(buf.toString())) {
          const abs = i.startsWith("./") ? a.replace(/[^/]+$/, "") + i.slice(2) : i;
          queue.push(abs);
        }
      }
    }
    console.log(`homepage transfer (gzip): ${(total / 1024).toFixed(1)} KB across ${seen.size + 1} files`);
    expect(total).toBeLessThanOrEqual(15 * 1024);
  });

  it("homepage CSS <= 4 KB gzipped and JS <= 4 KB gzipped", () => {
    const html = read("index.html").toString();
    const inlineCss = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join("");
    const inlineJs = [...html.matchAll(/<script(?![^>]*type="application\/ld\+json")[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join("");
    const css = gz(inlineCss + assetsOf(html).filter((a) => a.endsWith(".css")).map((a) => read(a).toString()).join(""));
    const js = gz(inlineJs + assetsOf(html).filter((a) => /\.m?js$/.test(a)).map((a) => read(a).toString()).join(""));
    console.log(`homepage CSS ${(css / 1024).toFixed(1)} KB, JS ${(js / 1024).toFixed(1)} KB (gzip)`);
    expect(css).toBeLessThanOrEqual(4 * 1024);
    expect(js).toBeLessThanOrEqual(4 * 1024);
  });

  it("compress-image: HTML + CSS + JS (incl. static imports) <= 25 KB gzipped before adding a file", () => {
    const html = read("compress-image/index.html").toString();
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
        for (const entry of staticImportsOf(bytes.toString())) {
          pending.push(entry.startsWith("./") ? asset.replace(/[^/]+$/, "") + entry.slice(2) : entry);
        }
      }
    }
    console.log(`compress-image transfer (gzip): ${(total / 1024).toFixed(1)} KB across ${seen.size + 1} files`);
    expect(total).toBeLessThanOrEqual(25 * 1024);
  });

  it("homepage references no WASM, workers, or engines", () => {
    const html = read("index.html").toString();
    expect(html).not.toMatch(/\.wasm/);
    for (const a of assetsOf(html)) expect(read(a).toString()).not.toMatch(/\.wasm|new Worker/);
  });

  it("every available tool has its own static page with unique title + description", () => {
    const titles = new Set<string>(), descs = new Set<string>();
    for (const t of availableTools()) {
      const p = join(DIST, t.id, "index.html");
      expect(existsSync(p), t.id).toBe(true);
      const html = readFileSync(p, "utf8");
      const title = html.match(/<title>([^<]+)<\/title>/)?.[1];
      const desc = html.match(/<meta name="description" content="([^"]+)"/)?.[1];
      expect(title, t.id).toBeTruthy(); expect(desc, t.id).toBeTruthy();
      expect(html).toMatch(/<link rel="canonical" href="https?:\/\/[^"]+"/);
      expect(html).toMatch(/<h1[\s>]/);
      titles.add(title!); descs.add(desc!);
    }
    expect(titles.size).toBe(availableTools().length);
    expect(descs.size).toBe(availableTools().length);
  });

  it("sitemap lists every available tool", () => {
    const files = readdirSync(DIST).filter((f) => f.startsWith("sitemap") && f.endsWith(".xml"));
    expect(files.length).toBeGreaterThan(0);
    const xml = files.map((f) => readFileSync(join(DIST, f), "utf8")).join("\n");
    for (const t of availableTools()) expect(xml, t.id).toContain(`/${t.id}`);
  });

  it("each WASM engine stays small (binary engine < 64 KB)", () => {
    const dir = join(DIST, "wasm");
    expect(existsSync(dir)).toBe(true);
    const bin = readdirSync(dir).filter((f) => f.startsWith("binary") && f.endsWith(".wasm"));
    expect(bin.length).toBe(1);
    const size = statSync(join(dir, bin[0])).size;
    console.log(`binary.wasm: ${size} bytes`);
    expect(size).toBeLessThan(64 * 1024);
  });

  it("no third-party origins are referenced from pages", () => {
    const html = read("index.html").toString();
    expect(html).not.toMatch(/<(script|link)[^>]+(src|href)="https?:\/\//);
  });
});

describe("font budget", () => {
  it("uses the system font: no font files are shipped", () => {
    const fonts: string[] = [];
    const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); statSync(p).isDirectory() ? walk(p) : /\.(woff2?|ttf|otf)$/.test(f) && fonts.push(p); } };
    walk(DIST);
    expect(fonts).toEqual([]);
  });
});
