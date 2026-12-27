import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { fetchQpdf, qpdfDir, zlibDir } from "./fetch-qpdf.mjs";
import { enginesDir, run } from "./zig.mjs";

export const pdfeditDir = join(enginesDir, "pdfedit");
const configDir = join(pdfeditDir, "config");

// libqpdf's source list without the command-line job code, the C API, the OpenSSL and
// GnuTLS crypto providers and the JPEG pipeline (replaced by src/pl_dct.cpp).
const qpdfSources = `
  BitStream BitWriter Buffer BufferInputSource ClosedFileInputSource ContentNormalizer
  CryptoRandomDataProvider FileInputSource InputSource InsecureRandomDataProvider JSON
  JSONHandler MD5 NNTree OffsetInputSource PDFVersion Pipeline Pl_AES_PDF Pl_ASCII85Decoder
  Pl_ASCIIHexDecoder Pl_Base64 Pl_Buffer Pl_Concatenate Pl_Count Pl_Discard Pl_Flate
  Pl_Function Pl_LZWDecoder Pl_OStream Pl_PNGFilter Pl_QPDFTokenizer Pl_RC4 Pl_RunLength
  Pl_SHA2 Pl_StdioFile Pl_String Pl_TIFFPredictor QPDF QPDFAcroFormDocumentHelper
  QPDFAnnotationObjectHelper QPDFCryptoProvider QPDFDocumentHelper QPDFEFStreamObjectHelper
  QPDFEmbeddedFileDocumentHelper QPDFExc QPDFFileSpecObjectHelper QPDFFormFieldObjectHelper
  QPDFLogger QPDFMatrix QPDFNameTreeObjectHelper QPDFNumberTreeObjectHelper QPDFObject
  QPDFObjectHandle QPDFObjectHelper QPDFOutlineDocumentHelper QPDFOutlineObjectHelper
  QPDFPageLabelDocumentHelper QPDFPageObjectHelper QPDFParser
  QPDFStreamFilter QPDFSystemError QPDFTokenizer QPDFUsage QPDFWriter QPDF_Array
  QPDF_Dictionary QPDF_Stream QPDF_String QPDF_encryption QPDF_json QPDF_linearization
  QPDF_objects QPDF_pages QTC QUtil RC4 ResourceFinder SecureRandomDataProvider
  SF_FlateLzwDecode global
  AES_PDF_native MD5_native QPDFCrypto_native RC4_native SHA2_native rijndael
`.trim().split(/\s+/).map((name) => join(qpdfDir, "libqpdf", name + ".cc"))
  .concat(["sha2.c", "sha2big.c"].map((name) => join(qpdfDir, "libqpdf", name)));

const zlibSources = "adler32 compress crc32 deflate infback inffast inflate inftrees trees uncompr zutil"
  .split(" ").map((name) => join(zlibDir, name + ".c"));

const includes = [
  "-I", configDir, "-I", join(qpdfDir, "include"), "-I", join(qpdfDir, "libqpdf"), "-I", zlibDir,
];
const defines = ["-DQPDF_DISABLE_QTC=1", "-DNDEBUG"];

export const ownSources = ["alloo_pdfedit.cpp", "pl_dct.cpp"].map((name) => join(pdfeditDir, "src", name));
export const ownWarnings = ["-Wall", "-Wextra", "-Werror"];

export const wasmTarget = [
  "-target", "wasm32-wasi", "-mcpu=generic+exception_handling", "-fwasm-exceptions",
];

function zigLib(zig) {
  const environment = run(zig, ["env"], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  const libDir = environment.match(/(?:\.lib_dir\s*=|"lib_dir"\s*:)\s*("(?:[^"\\]|\\.)*")/)?.[1];
  if (!libDir) throw new Error("Could not locate Zig's libraries.");
  return JSON.parse(libDir);
}

// Zig's WebAssembly C++ runtime is built without exceptions; these add throwing and catching.
function exceptionRuntime(zig) {
  const lib = zigLib(zig);
  const abi = join(lib, "libcxxabi"), unwind = join(lib, "libunwind");
  const common = ["-I", join(abi, "include"), "-I", join(unwind, "include"), "-I", join(lib, "libcxx", "src")];
  const files = [
    { source: join(abi, "src", "cxa_exception.cpp"), flags: ["-std=c++20", "-D_LIBCXXABI_BUILDING_LIBRARY",
      "-D_LIBCXXABI_HAS_NO_THREADS", "-D_LIBCPP_BUILDING_LIBRARY", ...common] },
    { source: join(abi, "src", "cxa_personality.cpp"), flags: ["-std=c++20", "-D_LIBCXXABI_BUILDING_LIBRARY",
      "-D_LIBCXXABI_HAS_NO_THREADS", "-D_LIBCPP_BUILDING_LIBRARY", ...common] },
    { source: join(unwind, "src", "Unwind-wasm.c"), flags: ["-std=c17", "-D_LIBUNWIND_HAS_NO_THREADS",
      "-D_LIBUNWIND_HIDE_SYMBOLS", ...common] },
  ];
  for (const file of files) if (!existsSync(file.source)) throw new Error("Zig's C++ runtime sources are missing. Use Zig 0.17.1.");
  return files;
}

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
      else files.push(path, readFileSync(path, "utf8"));
    }
  };
  walk(configDir);
  return files;
}

// Compiles each file once into a cache folder keyed by the flags and config headers; files
// are compiled one at a time to keep memory use low.
function compileAll(zig, label, jobs) {
  const objects = [];
  for (const { source, driver, flags } of jobs) {
    const key = digest([label, driver, ...flags, ...configDigest()]);
    const folder = join(pdfeditDir, "build", `obj-${label}`);
    mkdirSync(folder, { recursive: true });
    const object = join(folder, `${basename(source).replace(/\.\w+$/, "")}-${key}.o`);
    if (!existsSync(object) || statSync(object).mtimeMs < statSync(source).mtimeMs) {
      rmSync(object, { force: true });
      run(zig, [driver, ...flags, "-c", source, "-o", object]);
    }
    objects.push(object);
  }
  return objects;
}

function libraryJobs(extra) {
  return [
    ...qpdfSources.map((source) => source.endsWith(".c")
      ? { source, driver: "cc", flags: [...extra, "-std=c17", ...defines, ...includes] }
      : { source, driver: "c++", flags: [...extra, "-std=c++20", ...defines, ...includes] }),
    ...zlibSources.map((source) => ({ source, driver: "cc", flags: [...extra, "-std=c17", "-I", zlibDir] })),
  ];
}

function ownJobs(extra) {
  return ownSources.map((source) => ({
    source, driver: "c++", flags: [...extra, "-std=c++20", ...ownWarnings, ...defines, ...includes],
  }));
}

export async function buildPdfeditWasm(zig, output) {
  await fetchQpdf();
  const flags = [...wasmTarget, "-Os"];
  // The exception runtime is linked first so its definitions win over the stubs in Zig's
  // C++ runtime library.
  const objects = compileAll(zig, "wasm", [
    ...exceptionRuntime(zig).map(({ source, flags: own }) => ({
      source, driver: source.endsWith(".c") ? "cc" : "c++", flags: [...flags, ...own],
    })),
    ...libraryJobs([...flags, "-include", join(configDir, "wasm-compat.h")]),
    ...ownJobs(flags),
  ]);
  const exports = [
    "alloo_alloc", "alloo_free", "alloo_pdfedit_open", "alloo_pdfedit_pages", "alloo_pdfedit_close",
    "alloo_pdfedit_write", "alloo_pdfedit_output", "alloo_pdfedit_output_size",
    "alloo_pdfedit_output_free", "alloo_pdfedit_message", "alloo_pdfedit_lock_state", "alloo_pdfedit_unlock",
    "alloo_pdfedit_protect", "alloo_pdfedit_repair", "alloo_pdfedit_details", "alloo_pdfedit_remove_details",
    "alloo_pdfedit_compress_open", "alloo_pdfedit_image_info", "alloo_pdfedit_image_read",
    "alloo_pdfedit_image_replace", "alloo_pdfedit_compress_reset", "alloo_pdfedit_compress_write",
    "alloo_pdfedit_compress_close", "alloo_pdfedit_open_password", "alloo_pdfedit_open_blank",
    "alloo_pdfedit_page_size", "alloo_pdfedit_flatten", "alloo_pdfedit_pictures_open",
    "alloo_pdfedit_picture_info", "alloo_pdfedit_image_mask", "alloo_pdfedit_text_layer",
    "alloo_pdfedit_page_sizes", "alloo_pdfedit_stamp", "alloo_pdfedit_crop", "alloo_pdfedit_n_up",
  ];
  run(zig, [
    "c++", ...wasmTarget, "-Os", "-mexec-model=reactor", "-Wl,--export-memory", "-Wl,--strip-all",
    ...exports.map((symbol) => `-Wl,--export=${symbol}`), "-Wl,-z,stack-size=1048576",
    ...objects, join(configDir, "wasm-exceptions.s"), "-o", output,
  ]);
}

// Native objects for the engine tests: everything but the test's own main.
export async function pdfeditNativeObjects(zig) {
  await fetchQpdf();
  return compileAll(zig, "native", [...libraryJobs(["-O2"]), ...ownJobs(["-O2"])]);
}
