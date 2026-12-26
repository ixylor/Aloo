import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { cFiles, engineSources, findZig, nativeSuffix, root, run } from "./zig.mjs";
import { fetchMozjpeg } from "./fetch-mozjpeg.mjs";
import { jpegIncludes, jpegSources, jpegWarnings } from "./mozjpeg.mjs";
import { qrSources } from "./qrcodegen.mjs";
import { archiveIncludes, archiveSources } from "./miniz.mjs";

try {
  const zig = findZig();
  const test = process.argv.includes("--test");
  const flags = ["cc", "-std=c17", "-Wall", "-Wextra", "-Werror", "-O2"];
  const sanitizer = ["-fsanitize=undefined", "-fno-sanitize-recover=undefined"];
  const engines = engineSources();

  if (engines.length) {
    const temporary = mkdtempSync(join(tmpdir(), "alloo-ubsan-"));
    try {
      const probe = spawnSync(zig, [
        ...flags, ...sanitizer, "-x", "c", "-", "-o", join(temporary, "ubsan-probe" + nativeSuffix),
      ], {
        cwd: root, input: "int main(void) { return 0; }\n", stdio: ["pipe", "ignore", "ignore"],
      });
      if (probe.error) throw probe.error;
      if (probe.status === 0) flags.push(...sanitizer);
    } finally {
      rmSync(temporary, { recursive: true, force: true });
    }
  }

  for (const { name, dir, build, sources } of engines) {
    mkdirSync(build, { recursive: true });
    const jpeg = name === "image";
    if (jpeg) await fetchMozjpeg();
    const extra = jpeg ? [...jpegWarnings, ...jpegIncludes, ...jpegSources]
      : name === "qr" ? qrSources : name === "archive" ? [...archiveIncludes, ...archiveSources] : [];
    const libraries = jpeg && process.platform !== "win32" ? ["-lm"] : [];
    for (const testFile of cFiles(join(dir, "tests"))) {
      const output = join(build, basename(testFile, ".c") + nativeSuffix);
      run(zig, [...flags, ...extra, ...sources, testFile, ...libraries, "-o", output]);
      if (test) run(output, []);
    }
  }
} catch (error) {
  console.error(`Native build failed: ${error.message}`);
  process.exitCode = 1;
}
