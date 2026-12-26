import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("../", import.meta.url));
export const enginesDir = join(root, "engines");
export const nativeSuffix = process.platform === "win32" ? ".exe" : "";

export function findZig() {
  const candidates = [process.env.ZIG, "zig"];
  if (process.platform === "win32" && process.env.LOCALAPPDATA) {
    candidates.push(join(process.env.LOCALAPPDATA, "Microsoft", "WinGet", "Links", "zig.exe"));
  }
  for (const candidate of new Set(candidates.filter(Boolean))) {
    if (spawnSync(candidate, ["version"], { stdio: "ignore" }).status === 0) return candidate;
  }
  throw new Error("Zig could not be run. Install Zig and add it to PATH, or set ZIG to the compiler executable.");
}

export function cFiles(directory) {
  return existsSync(directory)
    ? readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".c"))
      .map((entry) => join(directory, entry.name)).sort()
    : [];
}

export function engineSources() {
  return readdirSync(enginesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => {
      const dir = join(enginesDir, name);
      return { name, dir, build: join(dir, "build"), sources: cFiles(join(dir, "src")) };
    }).filter(({ sources }) => sources.length);
}

export function run(executable, args, options = {}) {
  const result = spawnSync(executable, args, { cwd: root, stdio: "inherit", ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${executable} exited with ${result.status ?? result.signal}.`);
  return result.stdout;
}
