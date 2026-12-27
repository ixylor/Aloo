import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const dist = "apps/web/dist";
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)]);

describe("the built site can go live (run after `pnpm build`)", () => {
  it("stays inside Cloudflare Pages' limits", () => {
    const all = files(dist);
    expect(all.length).toBeLessThan(20_000);
    for (const file of all) expect(statSync(file).size, file).toBeLessThan(25 * 1024 ** 2);
  });
  it("names one address everywhere, and has a preview picture", () => {
    const home = readFileSync(`${dist}/index.html`, "utf8");
    const address = home.match(/og:url" content="(https:\/\/[^/"]+)\/"/)?.[1];
    expect(address).toBeTruthy();
    expect(readFileSync(`${dist}/robots.txt`, "utf8")).toContain(`Sitemap: ${address}/sitemap-index.xml`);
    expect(readFileSync(`${dist}/sitemap-index.xml`, "utf8")).toContain(address);
    expect(home).toContain(`og:image" content="${address}/og.png"`);
    expect(existsSync(`${dist}/og.png`)).toBe(true);
  });
  it("links to the privacy and licences pages, which carry the FFmpeg licence", () => {
    const home = readFileSync(`${dist}/index.html`, "utf8");
    for (const page of ["privacy", "licences"]) { expect(home).toContain(`href="/${page}"`); expect(existsSync(`${dist}/${page}/index.html`)).toBe(true); }
    expect(readFileSync(`${dist}/licences/index.html`, "utf8")).toMatch(/GNU LESSER GENERAL PUBLIC LICENSE/i);
  });
  it("keeps every page's own security policy, and loads nothing from other sites", () => {
    for (const file of files(dist).filter((name) => name.endsWith(".html"))) {
      const html = readFileSync(file, "utf8");
      expect(html, file).toMatch(/http-equiv="content-security-policy"/i);
      expect(html, file).not.toMatch(/<(?:script|img|iframe)[^>]+src="(?:https?:)?\/\//);
      expect(html, file).not.toMatch(/<link[^>]+rel="(?:stylesheet|preload|preconnect)"[^>]+href="(?:https?:)?\/\//);
    }
  });
});
