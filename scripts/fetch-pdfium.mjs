import { download } from "./download.mjs";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { enginesDir, run } from "./zig.mjs";

const parent = join(enginesDir, "pdfrender", "third_party");
export const pdfiumDir = join(parent, "pdfium");

// PDFium from the chromium/8242 branch, and the libraries its renderer needs at the revisions
// its DEPS file names (zlib is the same release the page editor uses). PDFium's own server
// builds its archives on request, so the bytes (timestamps) differ between downloads: that one
// is checked by a digest of its unpacked files instead (see treeDigest).
const pdfiumCommit = "2be387ab2df44893ceeafda0a692c20c48bad941";
const sources = [
  {
    name: "pdfium",
    target: pdfiumDir,
    url: `https://pdfium.googlesource.com/pdfium/+archive/${pdfiumCommit}.tar.gz`,
    folder: ".",
    treeSha256: "e2ecb1452c8d681bfbe364efc75f3ccc917b1d40567e9b6c64ce238ce9dfeb55",
  },
  {
    name: "FreeType",
    target: join(pdfiumDir, "third_party", "freetype", "src"),
    url: "https://codeload.github.com/freetype/freetype/tar.gz/28c9638df3886c45ef9ff59c2d2179d627c0301d",
    folder: "freetype-28c9638df3886c45ef9ff59c2d2179d627c0301d",
    sha256: "849b07d8cf06a29165c2100f674e8328685c9ff7db32608ce90043572e2ad563",
  },
  {
    name: "Abseil",
    target: join(pdfiumDir, "third_party", "abseil-cpp"),
    url: "https://codeload.github.com/abseil/abseil-cpp/tar.gz/refs/tags/20260817.0",
    folder: "abseil-cpp-20260817.0",
    sha256: "f7e05179df39c45434cad433f5783840bb3788ef322976f9138bc6b72b3a107d",
  },
  {
    name: "Highway",
    target: join(pdfiumDir, "third_party", "highway", "src"),
    url: "https://codeload.github.com/google/highway/tar.gz/2607d3b5b0113992fe84d3848859eae13b3b52c1",
    folder: "highway-2607d3b5b0113992fe84d3848859eae13b3b52c1",
    sha256: "741d705781e0b3e406beda8f1f994fbae01321237ce8023a1ad90fbaf7940c25",
  },
  {
    name: "fast_float",
    target: join(pdfiumDir, "third_party", "fast_float", "src"),
    url: "https://codeload.github.com/fastfloat/fast_float/tar.gz/dd25733fc73159330a883da357632ca517e17703",
    folder: "fast_float-dd25733fc73159330a883da357632ca517e17703",
    sha256: "c85925885d47136763f09586f890f0c67b415859d43bd5db4a6f7ac89dc2ca7f",
  },
  {
    name: "Dragonbox",
    target: join(pdfiumDir, "third_party", "dragonbox", "src"),
    url: "https://codeload.github.com/jk-jeon/dragonbox/tar.gz/beeeef91cf6fef89a4d4ba5e95d47ca64ccb3a44",
    folder: "dragonbox-beeeef91cf6fef89a4d4ba5e95d47ca64ccb3a44",
    sha256: "2646de322a13cdabeeff52863665a492adbd68242c66b5279a5cfefbaa301e39",
  },
  {
    // Character properties and right-to-left text order; built from its compiled-in tables,
    // without ICU's data file.
    name: "ICU",
    target: join(pdfiumDir, "third_party", "icu"),
    url: "https://github.com/unicode-org/icu/releases/download/release-79.1/icu4c-79.1-sources.tgz",
    folder: "icu",
    sha256: "06fa63ecb521048f8082f12ad988f6b678d90cbd88aafce24cbc94902b191d99",
  },
  {
    name: "zlib",
    target: join(pdfiumDir, "third_party", "zlib"),
    url: "https://codeload.github.com/madler/zlib/tar.gz/refs/tags/v1.3.2",
    folder: "zlib-1.3.2",
    sha256: "b99a0b86c0ba9360ec7e78c4f1e43b1cbdf1e6936c8fa0f6835c0cd694a495a1",
  },
];

// SHA-256 over every unpacked file's path and contents, in path order. Folders that other
// downloads fill in later are not part of it because it is taken straight after unpacking.
export function treeDigest(directory) {
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name !== ".source-sha256") files.push(path);
    }
  };
  walk(directory);
  const list = files.map((path) => relative(directory, path).split("\\").join("/")).sort();
  const hash = createHash("sha256");
  for (const name of list) {
    const content = createHash("sha256").update(readFileSync(join(directory, name))).digest("hex");
    hash.update(`${name}\0${content}\n`);
  }
  return hash.digest("hex");
}

function matches(stamp, value) {
  return existsSync(stamp) && readFileSync(stamp, "utf8") === value;
}

async function fetchSource({ name, target, url, folder, sha256, treeSha256 }) {
  const expected = sha256 ?? treeSha256;
  const stamp = join(target, ".source-sha256");
  if (matches(stamp, expected)) return;
  const response = await download(url, { timeoutMs: 600_000 });
  const archive = Buffer.from(await response.arrayBuffer());
  if (sha256 && createHash("sha256").update(archive).digest("hex") !== sha256) {
    throw new Error(`${name} source checksum does not match.`);
  }

  mkdirSync(parent, { recursive: true });
  const temporary = mkdtempSync(join(parent, "download-"));
  try {
    writeFileSync(join(temporary, "source.tar.gz"), archive);
    const unpacked = join(temporary, "unpacked");
    mkdirSync(unpacked);
    run("tar", ["-xmzf", "../source.tar.gz"], { cwd: unpacked });
    const source = join(unpacked, folder);
    if (treeSha256) {
      const actual = treeDigest(source);
      if (actual !== treeSha256) throw new Error(`${name} source checksum does not match (${actual}).`);
    }
    writeFileSync(join(source, ".source-sha256"), expected);
    if (existsSync(target)) {
      if (matches(stamp, expected)) return;
      throw new Error(`Move the existing ${name} source aside before fetching: ${target}`);
    }
    mkdirSync(dirname(target), { recursive: true });
    try {
      renameSync(source, target);
    } catch (error) {
      if (!matches(stamp, expected)) throw error;
    }
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

export async function fetchPdfium() {
  for (const source of sources) await fetchSource(source);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await fetchPdfium();
}
