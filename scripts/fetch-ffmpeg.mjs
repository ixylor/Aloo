import { download } from "./download.mjs";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { enginesDir, run } from "./zig.mjs";

const parent = join(enginesDir, "media", "third_party");

// Pinned FFmpeg release (LGPL-2.1-or-later build); checked against its SHA-256 before it is
// unpacked. The same archive is signed by the FFmpeg release key (ffmpeg-9.1.tar.gz.asc).
export const ffmpegSource = {
  version: "9.1",
  url: "https://ffmpeg.org/releases/ffmpeg-9.1.tar.gz",
  folder: "ffmpeg-9.1",
  sha256: "a7a5c7219a9232e2017f7584922b50e96c1d6d7b55737184f94e394a229d13c7",
};

export const ffmpegDir = join(parent, "ffmpeg");

function matches(stamp, sha256) {
  return existsSync(stamp) && readFileSync(stamp, "utf8") === sha256;
}

export async function fetchFfmpeg() {
  const { url, folder, sha256 } = ffmpegSource;
  const stamp = join(ffmpegDir, ".source-sha256");
  if (matches(stamp, sha256)) return;
  const response = await download(url, { timeoutMs: 600_000 });
  if (!response.ok) throw new Error(`FFmpeg download failed (HTTP ${response.status}).`);
  const archive = Buffer.from(await response.arrayBuffer());
  if (createHash("sha256").update(archive).digest("hex") !== sha256) {
    throw new Error("FFmpeg source checksum does not match.");
  }

  mkdirSync(parent, { recursive: true });
  const temporary = mkdtempSync(join(parent, "download-"));
  try {
    writeFileSync(join(temporary, "source.tar.gz"), archive);
    run("tar", ["-xzf", "source.tar.gz"], { cwd: temporary });
    const source = join(temporary, folder);
    writeFileSync(join(source, ".source-sha256"), sha256);
    if (existsSync(ffmpegDir)) {
      if (matches(stamp, sha256)) return;
      throw new Error(`Move the existing FFmpeg source aside before fetching: ${ffmpegDir}`);
    }
    try {
      renameSync(source, ffmpegDir);
    } catch (error) {
      if (!matches(stamp, sha256)) throw error;
    }
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await fetchFfmpeg();
}
