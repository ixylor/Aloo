import { join } from "node:path";
import { enginesDir } from "./zig.mjs";

// The deflate and inflate parts of miniz are vendored unchanged (MIT, see its LICENSE file).
// CRC-32 and the WebAssembly allocator are shared with the binary engine.
const archiveDir = join(enginesDir, "archive");
const minizDir = join(archiveDir, "third_party", "miniz");
export const archiveSources = [
  join(minizDir, "miniz_tdef.c"),
  join(minizDir, "miniz_tinfl.c"),
  join(enginesDir, "binary", "src", "crc32.c"),
  join(enginesDir, "binary", "src", "alloc.c"),
];
// miniz.h is replaced by a small header that leaves out miniz's ZIP, zlib and stdio parts.
export const archiveIncludes = ["-I", join(archiveDir, "config", "include"), "-I", minizDir];
// The WebAssembly build has no C library, so it uses small stand-in headers.
export const archiveWasmIncludes = ["-I", join(archiveDir, "config", "wasm-include")];
