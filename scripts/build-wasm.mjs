import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { engineSources, findZig, root, run } from "./zig.mjs";
import { fetchMozjpeg } from "./fetch-mozjpeg.mjs";
import { jpegIncludes, jpegSources, jpegWarnings } from "./mozjpeg.mjs";
import { qrSources, qrWasmIncludes } from "./qrcodegen.mjs";
import { archiveIncludes, archiveSources, archiveWasmIncludes } from "./miniz.mjs";
import { buildPdfeditWasm, pdfeditDir } from "./qpdf.mjs";
import { buildPdfrenderWasm, pdfrenderDir } from "./pdfium.mjs";
import { buildMediaWasm } from "./ffmpeg.mjs";
import { buildOcrWasm, ocrDir } from "./tesseract.mjs";
import { fetchOcrModels } from "./fetch-ocr-models.mjs";
import { fetchModel } from "./fetch-model.mjs";

try {
  const zig = findZig();
  const wasmDir = join(root, "apps/web/public/wasm");
  const manifestDir = join(root, "apps/web/src", "generated");
  const manifest = {};
  const outputs = new Set();

  const engines = engineSources();
  // The page editor is C++ (qpdf) and is built by scripts/qpdf.mjs.
  engines.push({ name: "pdfedit", dir: pdfeditDir, build: join(pdfeditDir, "build"), sources: [] });
  // The page drawer is C++ (PDFium) and is built by scripts/pdfium.mjs.
  engines.push({ name: "pdfrender", dir: pdfrenderDir, build: join(pdfrenderDir, "build"), sources: [] });
  // The text reader is C++ (Tesseract and Leptonica) and is built by scripts/tesseract.mjs.
  engines.push({ name: "ocr", dir: ocrDir, build: join(ocrDir, "build"), sources: [] });
  for (const { name, dir, build, sources } of engines) {
    mkdirSync(build, { recursive: true });
    const output = join(build, `${name}.wasm`);
    if (name === "pdfedit") {
      await buildPdfeditWasm(zig, output);
    } else if (name === "pdfrender") {
      await buildPdfrenderWasm(zig, output);
    } else if (name === "ocr") {
      await buildOcrWasm(zig, output);
    } else if (name === "media") {
      // FFmpeg's libraries (LGPL build) and the C interface over them: scripts/ffmpeg.mjs.
      await buildMediaWasm(zig, output);
    } else if (name === "image") {
      await fetchMozjpeg();
      const flags = ["-target", "wasm32-wasi", "-std=c17", "-O2", "-msimd128"];
      const exceptions = ["-Xclang", "-target-feature", "-Xclang", "+exception-handling"];
      const wrapper = join(build, "alloo_jpeg.o");
      // Zig 0.17 ships the WASI jump runtime source without linking it by default.
      const environment = run(zig, ["env"], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
      const libDir = environment.match(/(?:\.lib_dir\s*=|"lib_dir"\s*:)\s*("(?:[^"\\]|\\.)*")/)?.[1];
      if (!libDir) throw new Error("Could not locate Zig's WASI libraries.");
      const jumpSource = resolve(root, JSON.parse(libDir), "libc/wasi/libc-top-half/musl/src/setjmp/wasm32/rt.c");
      if (!existsSync(jumpSource)) throw new Error("Could not find the WASI jump runtime. Use Zig 0.17.1.");
      const jumpRuntime = join(build, "wasi-jump.o");
      const exports = ["alloo_alloc", "alloo_free", "alloo_jpeg_encode", "alloo_jpeg_decode"];
      // Run LLVM's jump lowering before the linker optimizes the codec.
      run(zig, [
        "cc", ...flags, "-Wall", "-Wextra", "-Werror", "-c",
        ...exceptions, "-mllvm", "-wasm-enable-sjlj",
        ...jpegIncludes, ...sources, "-o", wrapper,
      ]);
      run(zig, ["cc", ...flags, ...exceptions, "-c", jumpSource, "-o", jumpRuntime]);
      run(zig, [
        "cc", ...flags, "-flto", "-mexec-model=reactor", "-Wall", "-Wextra", "-Werror",
        "-Wl,--export-memory", "-Wl,--strip-all", ...exports.map((symbol) => `-Wl,--export=${symbol}`),
        ...jpegWarnings, ...jpegIncludes, wrapper, jumpRuntime, join(dir, "config/wasm-longjmp.s"),
        ...jpegSources, "-o", output,
      ]);
    } else run(zig, [
      "cc", "-target", "wasm32-freestanding", "-std=c17", "-Wall", "-Wextra", "-Werror",
      "-O2", "-nostdlib", "-Wl,--no-entry", "-Wl,--export-dynamic", "-Wl,--export-memory",
      "-Wl,--strip-all", ...(name === "qr" ? [...qrWasmIncludes, ...qrSources] : []),
      ...(name === "archive" ? [...archiveWasmIncludes, ...archiveIncludes, ...archiveSources] : []), ...sources, "-o", output,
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
  // The person finder for Remove image background (MODNet and ONNX Runtime Web).
  await fetchModel();
  // The text reader's language files (English and Hindi).
  await fetchOcrModels();
} catch (error) {
  console.error(`WASM build failed: ${error.message}`);
  process.exitCode = 1;
}
