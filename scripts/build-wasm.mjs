import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { engineSources, findZig, root, run } from "./zig.mjs";

try {
  const zig = findZig();
  const wasmDir = join(root, "apps/web/public/wasm");
  const manifestDir = join(root, "apps/web/src", "generated");
  const manifest = {};
  const outputs = new Set();

  for (const { name, build, sources } of engineSources()) {
    mkdirSync(build, { recursive: true });
    const output = join(build, `${name}.wasm`);
    run(zig, [
      "cc", "-target", "wasm32-freestanding", "-std=c17", "-Wall", "-Wextra", "-Werror",
      "-O2", "-nostdlib", "-Wl,--no-entry", "-Wl,--export-dynamic", "-Wl,--export-memory",
      "-Wl,--strip-all", ...sources, "-o", output,
    ]);
    const hash = createHash("sha256").update(readFileSync(output)).digest("hex").slice(0, 16);
    const filename = `${name}.${hash}.wasm`;
    mkdirSync(wasmDir, { recursive: true });
    copyFileSync(output, join(wasmDir, filename));
    outputs.add(filename);
    manifest[name] = `/wasm/${filename}`;
  }

  mkdirSync(manifestDir, { recursive: true });
  writeFileSync(join(manifestDir, "wasm-manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  for (const filename of readdirSync(wasmDir)) {
    if (/^[\w-]+\.[0-9a-f]{16}\.wasm$/.test(filename) && !outputs.has(filename)) {
      unlinkSync(join(wasmDir, filename));
    }
  }
} catch (error) {
  console.error(`WASM build failed: ${error.message}`);
  process.exitCode = 1;
}
