import { download } from "./download.mjs";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { enginesDir, run } from "./zig.mjs";

const parent = join(enginesDir, "ocr", "third_party");

// Pinned release archives; each is checked against its SHA-256 before it is unpacked.
const sources = {
  tesseract: {
    version: "5.5.6",
    url: "https://codeload.github.com/tesseract-ocr/tesseract/tar.gz/refs/tags/5.5.6",
    folder: "tesseract-5.5.6",
    sha256: "0344a7f4dee60cb59aa3898537db71e704657e7ed5d1ab3d4abf21f15c8a6cdd",
  },
  leptonica: {
    version: "1.87.0",
    url: "https://codeload.github.com/DanBloomberg/leptonica/tar.gz/refs/tags/1.87.0",
    folder: "leptonica-1.87.0",
    sha256: "fa2b40c5caea96d1bb93a97486262aed8731b69ce25a84a6bf5d25323e33f631",
  },
};

export const tesseractDir = join(parent, "tesseract");
export const leptonicaDir = join(parent, "leptonica");

function matches(stamp, sha256) {
  return existsSync(stamp) && readFileSync(stamp, "utf8") === sha256;
}

async function fetchSource(name, { url, folder, sha256 }) {
  const target = join(parent, name);
  const stamp = join(target, ".source-sha256");
  if (matches(stamp, sha256)) return;
  const response = await download(url, { timeoutMs: 300_000 });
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

export async function fetchTesseract() {
  for (const [name, source] of Object.entries(sources)) await fetchSource(name, source);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await fetchTesseract();
}
