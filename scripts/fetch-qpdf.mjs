import { download } from "./download.mjs";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { enginesDir, run } from "./zig.mjs";

const parent = join(enginesDir, "pdfedit", "third_party");

// Pinned release archives; each is checked against its SHA-256 before it is unpacked.
const sources = {
  qpdf: {
    version: "12.4.4",
    url: "https://codeload.github.com/qpdf/qpdf/tar.gz/refs/tags/v12.4.4",
    folder: "qpdf-12.4.4",
    sha256: "31986cd56d18568373f89e7970d1836333c0077e1d55f8923e15181b9c3969b5",
  },
  zlib: {
    version: "1.3.2",
    url: "https://codeload.github.com/madler/zlib/tar.gz/refs/tags/v1.3.2",
    folder: "zlib-1.3.2",
    sha256: "b99a0b86c0ba9360ec7e78c4f1e43b1cbdf1e6936c8fa0f6835c0cd694a495a1",
  },
};

export const qpdfDir = join(parent, "qpdf");
export const zlibDir = join(parent, "zlib");

function matches(stamp, sha256) {
  return existsSync(stamp) && readFileSync(stamp, "utf8") === sha256;
}

async function fetchSource(name, { url, folder, sha256 }) {
  const target = join(parent, name);
  const stamp = join(target, ".source-sha256");
  if (matches(stamp, sha256)) return;
  const response = await download(url, { timeoutMs: 300_000 });
  if (!response.ok) throw new Error(`${name} download failed (HTTP ${response.status}).`);
  const archive = Buffer.from(await response.arrayBuffer());
  if (createHash("sha256").update(archive).digest("hex") !== sha256) {
    throw new Error(`${name} source checksum does not match.`);
  }

  mkdirSync(parent, { recursive: true });
  const temporary = mkdtempSync(join(parent, "download-"));
  try {
    writeFileSync(join(temporary, "source.tar.gz"), archive);
    run("tar", ["-xzf", "source.tar.gz"], { cwd: temporary });
    const source = join(temporary, folder);
    writeFileSync(join(source, ".source-sha256"), sha256);
    if (existsSync(target)) {
      if (matches(stamp, sha256)) return;
      throw new Error(`Move the existing ${name} source aside before fetching: ${target}`);
    }
    try {
      renameSync(source, target);
    } catch (error) {
      if (!matches(stamp, sha256)) throw error;
    }
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

export async function fetchQpdf() {
  for (const [name, source] of Object.entries(sources)) await fetchSource(name, source);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await fetchQpdf();
}
