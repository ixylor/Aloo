import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const digest = (text) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;

/** Keeps only the page's own inline styles and scripts in its Content-Security-Policy. The build
 * lists the hashes of every page on every page, which would make all pages grow with each tool. */
export function keepOwnHashes(html, page = "page") {
  const own = new Set();
  for (const [, tag, attributes, content] of html.matchAll(/<(style|script)\b([^>]*)>([\s\S]*?)<\/\1>/g)) {
    if (tag === "style" || !/\ssrc=/.test(attributes)) own.add(digest(content));
  }
  const listed = new Set();
  const trimmed = html.replace(/(<meta http-equiv="content-security-policy" content=")([^"]*)(")/i, (_, start, policy, end) =>
    start + policy.replace(/ ?'sha256-[^']+'/g, (entry) => {
      const hash = entry.trim();
      if (!own.has(hash)) return "";
      listed.add(hash);
      return entry;
    }) + end);
  for (const hash of own) if (!listed.has(hash)) throw new Error(`${page}: an inline style or script is missing from its security policy.`);
  return trimmed;
}

export default function ownHashes() {
  return {
    name: "alloo-own-hashes",
    hooks: {
      "astro:build:done": async ({ dir }) => {
        const root = fileURLToPath(dir);
        for (const name of await readdir(root, { recursive: true })) {
          if (!name.endsWith(".html")) continue;
          const path = join(root, name);
          await writeFile(path, keepOwnHashes(await readFile(path, "utf8"), name));
        }
      },
    },
  };
}
