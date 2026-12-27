import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { fetchPdfium, pdfiumDir } from "./fetch-pdfium.mjs";
import { fetchMozjpeg } from "./fetch-mozjpeg.mjs";
import { jpegIncludes, jpegSources } from "./mozjpeg.mjs";
import { enginesDir, findZig, run } from "./zig.mjs";

export const pdfrenderDir = join(enginesDir, "pdfrender");
const configDir = join(pdfrenderDir, "config");
const buildDir = join(pdfrenderDir, "build");
const thirdParty = join(pdfiumDir, "third_party");

// The C and C++ files of one target in a PDFium BUILD.gn file: its main `sources` list (what
// every platform builds). Platform and feature additions are listed by hand below.
function gnSources(gnFile, target) {
  const text = readFileSync(join(pdfiumDir, gnFile), "utf8");
  const start = text.search(new RegExp(`(?:source_set|static_library)\\("${target}"\\)`));
  if (start < 0) throw new Error(`PDFium build target ${gnFile}:${target} not found.`);
  const listStart = text.indexOf("sources = [", start);
  const list = text.slice(listStart, text.indexOf("]", listStart));
  return [...list.matchAll(/"([^"]+\.(?:c|cc|cpp))"/g)].map(([, name]) => name.startsWith("//")
    ? join(pdfiumDir, name.slice(2)) : join(pdfiumDir, dirname(gnFile), name));
}

// Replaced by src/no_font_subsetting.cpp: subsetting fonts when saving needs HarfBuzz.
const leftOut = new Set(["core/fpdfapi/edit/cpdf_fontsubsetter.cpp"]);

// The renderer without JavaScript, XFA forms, Skia or system libraries: AGG draws the pages.
function pdfiumSources() {
  const at = (...names) => names.map((name) => join(pdfiumDir, name));
  return [
    ...gnSources("core/fxcrt/BUILD.gn", "fxcrt"), ...at("core/fxcrt/fx_memory_malloc.cpp"),
    ...gnSources("core/fdrm/BUILD.gn", "fdrm"),
    ...gnSources("core/fxge/BUILD.gn", "fxge"),
    ...at("core/fxge/freetype/fx_freetype.cpp", "core/fxge/agg/cfx_agg_bitmapcomposer.cpp",
      "core/fxge/agg/cfx_agg_cliprgn.cpp", "core/fxge/agg/cfx_agg_devicedriver.cpp",
      "core/fxge/agg/cfx_agg_imagerenderer.cpp"),
    ...gnSources("core/fxcodec/BUILD.gn", "fxcodec"),
    ...at("core/fxcodec/jpeg/libjpeg_scanline_decoder.cpp", "core/fxcodec/jpeg/jpeg_common.c"),
    ...["cmaps", "edit", "font", "page", "parser", "render"]
      .flatMap((name) => gnSources(`core/fpdfapi/${name}/BUILD.gn`, name)),
    ...gnSources("core/fpdfdoc/BUILD.gn", "fpdfdoc"),
    ...gnSources("core/fpdftext/BUILD.gn", "fpdftext"),
    ...gnSources("fpdfsdk/BUILD.gn", "fpdfsdk"),
    ...gnSources("fpdfsdk/pwl/BUILD.gn", "pwl"),
    ...gnSources("fpdfsdk/formfiller/BUILD.gn", "formfiller"),
    ...gnSources("fxjs/BUILD.gn", "fxjs"),
    ...gnSources("third_party/BUILD.gn", "fx_agg"),
  ].filter((source) => !leftOut.has(relative(pdfiumDir, source).split("\\").join("/")));
}

// Third-party C files, built with their own warnings left alone.
function libraryCSources() {
  return [
    ...gnSources("third_party/BUILD.gn", "fx_freetype"),
    ...gnSources("third_party/BUILD.gn", "fx_lcms2"),
    ...gnSources("third_party/BUILD.gn", "fx_libopenjpeg"),
    ...["adler32", "compress", "crc32", "deflate", "inffast", "inflate", "inftrees", "trees", "zutil"]
      .map((name) => join(thirdParty, "zlib", name + ".c")),
    ...jpegSources, join(dirname(jpegSources[0]), "jmemnobs.c"),
  ];
}

// The parts of Abseil (hash sets) and Highway (SIMD dispatch) that PDFium calls.
function libraryCppSources() {
  const absl = join(thirdParty, "abseil-cpp", "absl");
  const hwy = join(thirdParty, "highway", "src", "hwy");
  return [
    ...["container/internal/raw_hash_set.cc", "hash/internal/hash.cc", "hash/internal/city.cc",
      "base/internal/raw_logging.cc", "base/throw_delegate.cc"].map((name) => join(absl, name)),
    ...["abort.cc", "targets.cc", "per_target.cc"].map((name) => join(hwy, name)),
  ];
}

// ICU's character properties and bidirectional text, from its compiled-in tables.
function icuSources() {
  return ["uchar", "ubidi", "ubidiln", "ubidiwrt", "ubidi_props", "ucase", "utrie2", "ucptrie", "cmemory", "utf_impl",
    "ustring", "uinvchar", "unistr", "uobject", "appendable", "ustrtrns", "cstring"]
    .map((name) => join(thirdParty, "icu", "source", "common", name + ".cpp"));
}

const includes = [
  "-I", configDir, "-I", pdfiumDir,
  "-I", join(thirdParty, "freetype", "include"), "-I", join(thirdParty, "freetype", "src", "include"),
  "-I", join(thirdParty, "lcms", "src", "include"), "-I", join(thirdParty, "abseil-cpp"),
  "-I", join(thirdParty, "highway", "src"), "-I", join(thirdParty, "zlib"),
  "-I", join(thirdParty, "dragonbox", "src", "include"), "-I", join(thirdParty, "icu", "source", "common"),
  "-I", join(thirdParty, "libopenjpeg"),
  ...jpegIncludes,
];
const defines = [
  "-DNDEBUG", "-DOPJ_STATIC", "-DPDF_USE_AGG", "-DPDF_ENABLE_FREETYPE", "-DU_STATIC_IMPLEMENTATION", "-DUSE_SYSTEM_LIBJPEG", "-DFT2_BUILD_LIBRARY",
  '-DFT_CONFIG_MODULES_H="freetype-custom-config/ftmodule.h"',
  '-DFT_CONFIG_OPTIONS_H="freetype-custom-config/ftoption.h"',
  "-DHWY_BROKEN_TARGETS=0",
];
const quiet = ["-w"];

export const ownSources = ["alloo_pdfrender.cpp", "platform.cpp", "no_font_subsetting.cpp", "no_table_sampling.cpp", "icu_pieces.cpp"].map((name) => join(pdfrenderDir, "src", name));
export const ownWarnings = ["-Wall", "-Wextra", "-Werror"];

// ALLOO_NATIVE_TARGET (a Zig target such as x86_64-linux-gnu) builds the native objects and the
// page drawer's test for another system, with the objects cached in their own folder, so a
// compile or link failure seen only in CI can be reproduced on any machine:
//   ALLOO_NATIVE_TARGET=x86_64-linux-gnu node scripts/build-native.mjs
// links that test without running it, and builds nothing else. (Building for another system
// does not search that machine's /usr/include, so header clashes with installed libraries
// only show on the system itself.)
export const nativeTarget = process.env.ALLOO_NATIVE_TARGET || "";

export const wasmTarget = ["-target", "wasm32-wasi", "-msimd128"];
// PDFium's JPEG reader recovers from bad files with setjmp/longjmp, which WebAssembly runs on
// its exception instructions.
const jumpFlags = ["-Xclang", "-target-feature", "-Xclang", "+exception-handling", "-mllvm", "-wasm-enable-sjlj"];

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
      else files.push(relative(configDir, path), readFileSync(path, "utf8"));
    }
  };
  walk(configDir);
  return files;
}

// Compiles each file once into a cache folder keyed by its flags and the config headers, one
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
    const name = relative(pdfrenderDir, source).replace(/[\\/]/g, "_").replace(/\.\w+$/, "");
    const object = join(folder, `${name}-${key}.o`);
    if (!existsSync(object) || statSync(object).mtimeMs < statSync(source).mtimeMs) {
      rmSync(object, { force: true });
      if (process.env.ALLOO_VERBOSE) console.log(`[${done + 1}/${jobs.length}] ${name}`);
      try {
        run(zig, [driver, ...flags, "-c", source, "-o", object]);
      } catch (error) {
        if (!keepGoing) throw error;
        failed.push(relative(pdfrenderDir, source));
      }
    }
    done++;
    objects.push(object);
  }
  if (failed.length) throw new Error(`${failed.length} files did not compile:\n${failed.join("\n")}`);
  return objects;
}

// For the native tests on Windows: there is no posix_memalign (PDFium's only caller of it,
// FX_AlignedAlloc, is never used), and two files reach windows.h through the C library, whose
// GDI macros rename GetCharWidth.
function windowsHost(source) {
  if (source.endsWith("fx_memory.cpp")) return ["-Dposix_memalign(pointer,alignment,size)=12"];
  if (/(?:fpdf_edittext|cpwl_edit_impl|fpdf_annot)\.cpp$/.test(source)) return ["-DNOGDI"];
  return [];
}

export function pdfrenderJobs(extra, wasm) {
  const jump = wasm ? jumpFlags : [];
  const job = (source, own, paths = includes) => /\.c$/.test(source)
    ? { source, driver: "cc", flags: [...extra, "-std=c17", ...jump, ...defines, ...own, ...paths] }
    : { source, driver: "c++", flags: [...extra, "-std=c++20", "-fno-exceptions", "-fno-rtti", ...jump, ...defines, ...own, ...paths] };
  // Our own files are held to our warnings; PDFium's headers are not.
  const systemIncludes = includes.map((flag) => flag === "-I" ? "-isystem" : flag);
  // ICU, and src/icu_pieces.cpp which fills in for three of its files, built alike everywhere:
  // without U_CHARSET_IS_UTF8 set, Linux and macOS turn it on, and unistr.cpp then brings its
  // own UnicodeString(const char*) (clashing with ours) that needs stringpiece.cpp.
  const icu = [...(wasm ? ["-include", join(configDir, "icu-single-thread.h")] : []),
    "-DU_COMMON_IMPLEMENTATION", "-DU_CHARSET_IS_UTF8=0"];
  return [
    ...pdfiumSources().map((source) => job(source, !wasm && !nativeTarget && process.platform === "win32" ? [...quiet, ...windowsHost(source)] : quiet)),
    // OpenJPEG's file reading uses POSIX fseeko/ftello (never called: PDFium reads from memory).
    ...libraryCSources().map((source) => job(source,
      source.includes("libopenjpeg") ? [...quiet, "-D_POSIX_C_SOURCE=200809L"] : quiet)),
    ...libraryCppSources().map((source) => job(source, quiet)),
    ...icuSources().map((source) => job(source, [...quiet, ...icu])),
    // ICU's headers include each other by "unicode/..." paths that a native Linux compiler also
    // looks up in /usr/include, which Zig searches before any -isystem folder: an installed ICU
    // replaces ours, as on CI's Ubuntu runners. So icu_pieces.cpp takes ICU's folder with -I.
    ...ownSources.map((source) => source.endsWith("icu_pieces.cpp")
      ? job(source, [...ownWarnings, ...icu]) : job(source, ownWarnings, systemIncludes)),
  ];
}

export function responseFile(objects, label) {
  const file = join(buildDir, `objects-${label}.txt`);
  writeFileSync(file, objects.map((object) => `"${object.replace(/\\/g, "/")}"`).join("\n") + "\n");
  return file;
}

function zigLib(zig) {
  const environment = run(zig, ["env"], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  const libDir = environment.match(/(?:\.lib_dir\s*=|"lib_dir"\s*:)\s*("(?:[^"\\]|\\.)*")/)?.[1];
  if (!libDir) throw new Error("Could not locate Zig's libraries.");
  return JSON.parse(libDir);
}

export const pdfrenderExports = [
  "alloo_alloc", "alloo_free", "alloo_pdfrender_open", "alloo_pdfrender_close",
  "alloo_pdfrender_page_count", "alloo_pdfrender_page_size", "alloo_pdfrender_render",
  "alloo_pdfrender_pixels", "alloo_pdfrender_width", "alloo_pdfrender_height",
  "alloo_pdfrender_release", "alloo_pdfrender_text", "alloo_pdfrender_text_units",
  "alloo_pdfrender_text_lines", "alloo_pdfrender_text_boxes", "alloo_pdfrender_text_release",
  "alloo_pdfrender_words", "alloo_pdfrender_pictures", "alloo_pdfrender_picture_boxes",
  "alloo_pdfrender_pictures_release",
];

async function wasmObjects(zig, options) {
  await fetchPdfium();
  await fetchMozjpeg();
  const jumpSource = join(zigLib(zig), "libc/wasi/libc-top-half/musl/src/setjmp/wasm32/rt.c");
  if (!existsSync(jumpSource)) throw new Error("Could not find the WASI jump runtime. Use Zig 0.17.1.");
  const flags = [...wasmTarget, "-Os"];
  return compileAll(zig, "wasm", [
    { source: jumpSource, driver: "cc", flags: [...flags, ...jumpFlags.slice(0, 4)] },
    ...pdfrenderJobs(flags, true),
  ], options);
}

export async function buildPdfrenderWasm(zig, output) {
  const objects = await wasmObjects(zig);
  run(zig, [
    "c++", ...wasmTarget, "-Os", "-mexec-model=reactor", "-Wl,--export-memory", "-Wl,--strip-all",
    "-Wl,--gc-sections", ...pdfrenderExports.map((symbol) => `-Wl,--export=${symbol}`),
    "-Wl,-z,stack-size=1048576", `@${responseFile(objects, "wasm")}`,
    join(enginesDir, "image", "config", "wasm-longjmp.s"), "-o", output,
  ]);
}

// Native objects for the engine tests: everything but the test's own main.
export async function pdfrenderNativeObjects(zig, options) {
  await fetchPdfium();
  await fetchMozjpeg();
  const target = nativeTarget ? ["-target", nativeTarget] : [];
  return compileAll(zig, nativeTarget ? `native-${nativeTarget}` : "native",
    pdfrenderJobs([...target, "-O2"], false), options);
}

// `node scripts/pdfium.mjs wasm|native` compiles (and caches) every object file without linking,
// carrying on past failures and listing them at the end.
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const zig = findZig();
  const options = { keepGoing: true };
  if (process.argv[2] === "native") await pdfrenderNativeObjects(zig, options);
  else await wasmObjects(zig, options);
}
