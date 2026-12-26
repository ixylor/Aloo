import { join } from "node:path";
import { enginesDir } from "./zig.mjs";

// Nayuki's QR Code generator library is vendored unchanged (MIT, see its LICENSE file).
const qrcodegenDir = join(enginesDir, "qr", "third_party", "qrcodegen");
export const qrSources = [join(qrcodegenDir, "qrcodegen.c")];
// The WebAssembly build has no C library, so it uses small stand-in headers.
export const qrWasmIncludes = ["-I", join(enginesDir, "qr", "config", "include")];
