import { download } from "./download.mjs";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { enginesDir, run } from "./zig.mjs";

const version = "4.1.5";
const sha256 = "9fcbb7171f6ac383f5b391175d6fb3acde5e64c4c4727274eade84ed0998fcc1";
const parent = join(enginesDir, "image", "third_party");
export const mozjpegDir = join(parent, "mozjpeg");
const stamp = join(mozjpegDir, ".source-sha256");

export async function fetchMozjpeg() {
  if (existsSync(stamp) && readFileSync(stamp, "utf8") === sha256) return;
  const url = `https://codeload.github.com/mozilla/mozjpeg/tar.gz/refs/tags/v${version}`;
  const response = await download(url, { timeoutMs: 120_000 });
  if (!response.ok) throw new Error(`MozJPEG download failed (HTTP ${response.status}).`);
  const archive = Buffer.from(await response.arrayBuffer());
  if (createHash("sha256").update(archive).digest("hex") !== sha256) {
    throw new Error("MozJPEG source checksum does not match.");
  }

  mkdirSync(parent, { recursive: true });
  const temporary = mkdtempSync(join(parent, "download-"));
  try {
    const tarball = join(temporary, "source.tar.gz");
    writeFileSync(tarball, archive);
    run("tar", ["-xzf", "source.tar.gz"], { cwd: temporary });
    const source = join(temporary, `mozjpeg-${version}`);
    writeFileSync(join(source, ".source-sha256"), sha256);
    if (existsSync(mozjpegDir)) {
      if (existsSync(stamp) && readFileSync(stamp, "utf8") === sha256) return;
      throw new Error(`Move the existing MozJPEG source aside before fetching: ${mozjpegDir}`);
    }
    try {
      renameSync(source, mozjpegDir);
    } catch (error) {
      if (!existsSync(stamp) || readFileSync(stamp, "utf8") !== sha256) throw error;
    }
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await fetchMozjpeg();
}
