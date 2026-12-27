import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
// @ts-expect-error plain build script
import { keepOwnHashes } from "../../apps/web/own-hashes.mjs";

const hash = (text: string) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;
const page = (scripts: string[], styles: string[]) => `<!doctype html><head><meta http-equiv="content-security-policy" content="default-src 'self'; script-src 'self' ${scripts.map(hash).join(" ")}; style-src 'self' ${styles.map(hash).join(" ")};">`
  + `<style>a{b:c}</style></head><body><script src="/x.js"></script><script>run()</script><script type="application/ld+json">{"a":1}</script></body>`;

describe("security policy of each page", () => {
  it("keeps the page's own styles and scripts and drops everyone else's", () => {
    const html = keepOwnHashes(page(["run()", '{"a":1}', "other()"], ["a{b:c}", "z{}", "y{}"]));
    for (const text of ["run()", '{"a":1}', "a{b:c}"]) expect(html).toContain(hash(text));
    for (const text of ["other()", "z{}", "y{}"]) expect(html).not.toContain(hash(text));
    expect(html).toContain("default-src 'self'; script-src 'self' 'sha256-");
  });

  it("stops the build when a page's own style or script is not allowed", () => {
    expect(() => keepOwnHashes(page(["run()", '{"a":1}'], ["z{}"]), "x.html")).toThrow(/x\.html.*missing/);
  });
});
