import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { fetchTesseract, leptonicaDir, tesseractDir } from "./fetch-tesseract.mjs";
import { enginesDir, findZig, run } from "./zig.mjs";

export const ocrDir = join(enginesDir, "ocr");
const configDir = join(ocrDir, "config");
const buildDir = join(ocrDir, "build");

// Tesseract's library sources from its own list (cmake/SourceLists.cmake): the LSTM line
// reader only (no legacy engine, so no character classifier or old word search), no
// drawing window, no C API, no output formats but plain text and hOCR, and the plain
// (non-x86, non-ARM) arithmetic.
function tesseractSources() {
  const text = readFileSync(join(tesseractDir, "cmake", "SourceLists.cmake"), "utf8");
  const list = (name) => {
    const match = text.match(new RegExp(`set\\(${name}\\s+([^)]*)\\)`));
    if (!match) throw new Error(`Tesseract source list ${name} not found.`);
    return match[1].trim().split(/\s+/);
  };
  const legacy = new Set(list("TESSERACT_SRC_LEGACY"));
  const skip = new Set(["capi", "altorenderer", "lstmboxrenderer", "pagerenderer", "pdfrenderer", "wordstrboxrenderer"]
    .map((name) => `src/api/${name}.cpp`));
  return ["API", "CCMAIN", "CCSTRUCT", "CCUTIL", "CLASSIFY", "CUTIL", "DICT", "LSTM", "TEXTORD", "WORDREC", "ARCH"]
    .flatMap((part) => list(`TESSERACT_SRC_${part}`))
    .filter((name) => !legacy.has(name) && !skip.has(name))
    .map((name) => join(tesseractDir, name));
}

// Leptonica's picture routines, without any image file library (their stubs are built) and
// without its Windows bitmap helper.
function leptonicaSources() {
  const src = join(leptonicaDir, "src");
  return readdirSync(src).filter((name) => name.endsWith(".c") && name !== "leptwin.c").sort().map((name) => join(src, name));
}

const tesseractIncludes = [
  "-I", configDir, "-I", join(tesseractDir, "include"),
  ...["api", "arch", "ccmain", "ccstruct", "ccutil", "classify", "cutil", "dict", "lstm", "textord", "viewer", "wordrec"]
    .flatMap((name) => ["-I", join(tesseractDir, "src", name)]),
  "-I", join(leptonicaDir, "src"),
];
const leptonicaIncludes = ["-I", configDir, "-I", join(leptonicaDir, "src")];
const defines = ["-DHAVE_CONFIG_H", "-DNDEBUG", "-DDISABLED_LEGACY_ENGINE", "-DGRAPHICS_DISABLED"];
const quiet = ["-w"];

export const ownSources = [join(ocrDir, "src", "alloo_ocr.cpp")];
export const ownWarnings = ["-Wall", "-Wextra", "-Werror"];

export const wasmTarget = [
  "-target", "wasm32-wasi", "-mcpu=generic+exception_handling+simd128", "-fwasm-exceptions",
];

function digest(parts) {
  const hash = createHash("sha256");
  for (const part of parts) hash.update(part).update("\0");
  return hash.digest("hex").slice(0, 12);
}

function configDigest() {
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.(?:h|hpp)$/.test(entry.name)) files.push(relative(configDir, path), readFileSync(path, "utf8"));
    }
  };
  walk(configDir);
  return files;
}

// Compiles each file once into a cache folder keyed by its flags and the config headers (the
// headers only: each source is its own job), one
// file at a time to keep memory use low.
function compileAll(zig, label, jobs, { keepGoing = false } = {}) {
  const config = configDigest();
  const folder = join(buildDir, `obj-${label}`);
  mkdirSync(folder, { recursive: true });
  const objects = [];
  const failed = [];
  let done = 0;
  for (const { source, driver, flags } of jobs) {
    const key = digest([label, driver, ...flags, ...config]);
    const name = relative(ocrDir, source).replace(/[\\/:]/g, "_").replace(/\.\w+$/, "");
    const object = join(folder, `${name.slice(-80)}-${key}.o`);
    if (!existsSync(object) || statSync(object).mtimeMs < statSync(source).mtimeMs) {
      rmSync(object, { force: true });
      if (process.env.ALLOO_VERBOSE) console.log(`[${done + 1}/${jobs.length}] ${name}`);
      try {
        run(zig, [driver, ...flags, "-c", source, "-o", object]);
      } catch (error) {
        if (!keepGoing) throw error;
        failed.push(relative(ocrDir, source));
      }
    }
    done++;
    objects.push(object);
  }
  if (failed.length) throw new Error(`${failed.length} files did not compile:\n${failed.join("\n")}`);
  return objects;
}

function zigLib(zig) {
  const environment = run(zig, ["env"], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  const libDir = environment.match(/(?:\.lib_dir\s*=|"lib_dir"\s*:)\s*("(?:[^"\\]|\\.)*")/)?.[1];
  if (!libDir) throw new Error("Could not locate Zig's libraries.");
  return JSON.parse(libDir);
}

// Zig's WebAssembly C++ runtime is built without exceptions; these add throwing and catching
// (as for the page editor, scripts/qpdf.mjs).
function exceptionRuntime(zig, flags) {
  const lib = zigLib(zig);
  const abi = join(lib, "libcxxabi"), unwind = join(lib, "libunwind");
  const common = ["-I", join(abi, "include"), "-I", join(unwind, "include"), "-I", join(lib, "libcxx", "src")];
  const cxx = ["-std=c++20", "-D_LIBCXXABI_BUILDING_LIBRARY", "-D_LIBCXXABI_HAS_NO_THREADS", "-D_LIBCPP_BUILDING_LIBRARY", ...common];
  const files = [
    { source: join(abi, "src", "cxa_exception.cpp"), driver: "c++", flags: [...flags, ...cxx] },
    { source: join(abi, "src", "cxa_personality.cpp"), driver: "c++", flags: [...flags, ...cxx] },
    { source: join(unwind, "src", "Unwind-wasm.c"), driver: "cc", flags: [...flags, "-std=c17", "-D_LIBUNWIND_HAS_NO_THREADS", "-D_LIBUNWIND_HIDE_SYMBOLS", ...common] },
  ];
  for (const file of files) if (!existsSync(file.source)) throw new Error("Zig's C++ runtime sources are missing. Use Zig 0.17.1.");
  return files;
}

export function ocrJobs(extra, wasm) {
  const systemIncludes = tesseractIncludes.map((flag) => flag === "-I" ? "-isystem" : flag);
  // WebAssembly has no threads, files or process clocks: see config/wasi-compat.h and .hpp.
  const cCompat = wasm ? ["-include", join(configDir, "wasi-compat.h")] : [];
  const cppCompat = wasm ? ["-include", join(configDir, "wasi-compat.hpp")] : [];
  return [
    ...(wasm ? [{ source: join(ocrDir, "wasi", "stubs.c"), driver: "cc", flags: [...extra, "-std=c17", ...ownWarnings] }] : []),
    ...leptonicaSources().map((source) => ({
      source, driver: "cc", flags: [...extra, "-std=gnu17", ...defines, ...quiet, ...cCompat, ...leptonicaIncludes],
    })),
    ...tesseractSources().map((source) => ({
      source, driver: "c++",
      flags: [...extra, "-std=c++17", ...defines, ...quiet, ...cppCompat, ...tesseractIncludes,
        ...(source.endsWith("errcode.cpp") ? ["-include", join(configDir, "no-abort.h")] : [])],
    })),
    ...ownSources.map((source) => ({
      source, driver: "c++", flags: [...extra, "-std=c++17", ...defines, ...ownWarnings, ...cppCompat, ...systemIncludes],
    })),
  ];
}

export function responseFile(objects, label) {
  const file = join(buildDir, `objects-${label}.txt`);
  mkdirSync(buildDir, { recursive: true });
  writeFileSync(file, objects.map((object) => `"${object.replace(/\\/g, "/")}"`).join("\n") + "\n");
  return file;
}

export const ocrExports = [
  "alloo_alloc", "alloo_free", "alloo_ocr_init", "alloo_ocr_recognize", "alloo_ocr_result",
  "alloo_ocr_result_size", "alloo_ocr_words_text", "alloo_ocr_words_text_size", "alloo_ocr_text", "alloo_ocr_text_data",
  "alloo_ocr_release", "alloo_ocr_close", "alloo_ocr_message",
];

async function wasmObjects(zig, options) {
  await fetchTesseract();
  const flags = [...wasmTarget, "-O2"];
  return compileAll(zig, "wasm", [...exceptionRuntime(zig, flags), ...ocrJobs(flags, true)], options);
}

export async function buildOcrWasm(zig, output) {
  const objects = await wasmObjects(zig);
  run(zig, [
    "c++", ...wasmTarget, "-O2", "-mexec-model=reactor", "-Wl,--export-memory", "-Wl,--strip-all",
    "-Wl,--gc-sections", ...ocrExports.map((symbol) => `-Wl,--export=${symbol}`),
    "-Wl,-z,stack-size=2097152", `@${responseFile(objects, "wasm")}`,
    join(configDir, "wasm-exceptions.s"), "-o", output,
  ]);
}

// Native objects for the engine tests: everything but the test's own main.
export async function ocrNativeObjects(zig, options) {
  await fetchTesseract();
  return compileAll(zig, "native", ocrJobs(["-O2"], false), options);
}

// `node scripts/tesseract.mjs wasm|native` compiles (and caches) every object file without
// linking, carrying on past failures and listing them at the end.
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const zig = findZig();
  const options = { keepGoing: true };
  if (process.argv[2] === "native") await ocrNativeObjects(zig, options);
  else await wasmObjects(zig, options);
}
