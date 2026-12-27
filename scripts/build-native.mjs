import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { cFiles, engineSources, findZig, nativeSuffix, root, run } from "./zig.mjs";
import { fetchMozjpeg } from "./fetch-mozjpeg.mjs";
import { jpegIncludes, jpegSources, jpegWarnings } from "./mozjpeg.mjs";
import { qrSources } from "./qrcodegen.mjs";
import { archiveIncludes, archiveSources } from "./miniz.mjs";
import { pdfeditDir, pdfeditNativeObjects } from "./qpdf.mjs";
import { nativeTarget, pdfrenderDir, pdfrenderNativeObjects, responseFile as pdfiumResponseFile } from "./pdfium.mjs";
import { ocrDir, ocrNativeObjects, responseFile as ocrResponseFile } from "./tesseract.mjs";
import { ocrModel, ocrModels } from "./fetch-ocr-models.mjs";
import { ffmpegNativeObjects, mediaDir, mediaSource, ownFlags, responseFile } from "./ffmpeg.mjs";

const cOnly = ["cc", "-std=c17", "-Wall", "-Wextra", "-Werror", "-O2"];
// Set by ALLOO_NATIVE_TARGET (see scripts/pdfium.mjs): build for another system, link only.
const target = nativeTarget ? ["-target", nativeTarget] : [];
const targetSuffix = nativeTarget ? `-${nativeTarget}` : "";

// The PDF writer the page editor and page drawer tests use to make test files.
function pdfHelpers(zig, build) {
  return cFiles(join(root, "engines", "pdf", "src")).map((source) => {
    const object = join(build, "test-" + basename(source, ".c") + targetSuffix + ".o");
    run(zig, [...cOnly, ...target, "-c", source, "-o", object]);
    return object;
  });
}

// The page drawer is C++ (PDFium): its C test (which makes PDFs with engines/pdf and JPEGs
// with MozJPEG) is linked with zig c++ against the cached PDFium objects.
async function pdfrenderTests(zig, helpers, test) {
  const renderBuild = join(pdfrenderDir, "build");
  const pdfium = pdfiumResponseFile(await pdfrenderNativeObjects(zig), "native" + targetSuffix);
  for (const testFile of cFiles(join(pdfrenderDir, "tests"))) {
    const name = basename(testFile, ".c") + targetSuffix;
    const testObject = join(renderBuild, name + ".o");
    const output = join(renderBuild, name + (nativeTarget ? "" : nativeSuffix));
    run(zig, [...cOnly, ...target, ...jpegIncludes, "-c", testFile, "-o", testObject]);
    run(zig, ["c++", ...target, "-O2", testObject, ...helpers, `@${pdfium}`, "-o", output]);
    if (test && !nativeTarget) run(output, []);
  }
}

if (nativeTarget) {
  try {
    const zig = findZig();
    const build = join(pdfrenderDir, "build");
    mkdirSync(build, { recursive: true });
    await fetchMozjpeg();
    await pdfrenderTests(zig, pdfHelpers(zig, build), false);
    console.log(`Linked the page drawer test for ${nativeTarget} (not run).`);
  } catch (error) {
    console.error(`Native build for ${nativeTarget} failed: ${error.message}`);
    process.exitCode = 1;
  }
} else try {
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
    if (name === "media") continue; // built below with FFmpeg's libraries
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

  // The page editor is C++ (qpdf): its C test and the PDF writer it uses to make test files
  // are compiled on their own and linked with zig c++.
  const build = join(pdfeditDir, "build");
  mkdirSync(build, { recursive: true });
  const objects = await pdfeditNativeObjects(zig);
  const helpers = pdfHelpers(zig, build);
  for (const testFile of cFiles(join(pdfeditDir, "tests"))) {
    const testObject = join(build, basename(testFile, ".c") + ".o");
    const output = join(build, basename(testFile, ".c") + nativeSuffix);
    run(zig, [...cOnly, "-c", testFile, "-o", testObject]);
    run(zig, ["c++", "-O2", testObject, ...helpers, ...objects, "-o", output]);
    if (test) run(output, []);
  }

  await pdfrenderTests(zig, helpers, test);

  // The text reader is C++ (Tesseract and Leptonica): its C test draws its pictures with the
  // page drawer, so it is linked with zig c++ against both engines' cached objects.
  const ocrBuild = join(ocrDir, "build");
  mkdirSync(ocrBuild, { recursive: true });
  const models = Object.fromEntries(Object.keys(ocrModels).map((name) => [name,
    join(root, "build", "models", `${name}-${ocrModels[name].sha256.slice(0, 16)}.traineddata`)]));
  for (const name of Object.keys(ocrModels)) await ocrModel(name);
  const ocrObjects = ocrResponseFile(await ocrNativeObjects(zig), "native");
  const renderObjects = pdfiumResponseFile(await pdfrenderNativeObjects(zig), "native");
  for (const testFile of cFiles(join(ocrDir, "tests"))) {
    const testObject = join(ocrBuild, basename(testFile, ".c") + ".o");
    const output = join(ocrBuild, basename(testFile, ".c") + nativeSuffix);
    run(zig, [...cOnly, `-DALLOO_ENG_MODEL="${models.eng.replace(/\\/g, "/")}"`,
      `-DALLOO_HIN_MODEL="${models.hin.replace(/\\/g, "/")}"`, "-c", testFile, "-o", testObject]);
    run(zig, ["c++", "-O2", testObject, `@${ocrObjects}`, `@${renderObjects}`,
      ...(process.platform === "win32" ? [] : ["-lm"]), "-o", output]);
    if (test) run(output, []);
  }

  // The media engine: its C interface and test, linked with FFmpeg's libraries (compiled once
  // and cached in engines/media/build).
  const mediaBuild = join(mediaDir, "build");
  mkdirSync(mediaBuild, { recursive: true });
  const ffmpeg = responseFile(await ffmpegNativeObjects(zig), "native");
  const own = ["cc", ...ownFlags, "-O2", ...flags.filter((flag) => flag.startsWith("-fsanitize") || flag.startsWith("-fno-sanitize"))];
  const mediaObject = join(mediaBuild, "alloo_media-native.o");
  run(zig, [...own, "-c", mediaSource, "-o", mediaObject]);
  for (const testFile of cFiles(join(mediaDir, "tests"))) {
    const testObject = join(mediaBuild, basename(testFile, ".c") + ".o");
    const output = join(mediaBuild, basename(testFile, ".c") + nativeSuffix);
    run(zig, [...own, "-c", testFile, "-o", testObject]);
    run(zig, [...own, testObject, mediaObject, `@${ffmpeg}`, ...(process.platform === "win32" ? [] : ["-lm"]), "-o", output]);
    if (test) run(output, []);
  }
} catch (error) {
  console.error(`Native build failed: ${error.message}`);
  process.exitCode = 1;
}
