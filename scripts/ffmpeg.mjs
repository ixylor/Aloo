import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { ffmpegDir, fetchFfmpeg } from "./fetch-ffmpeg.mjs";
import { enginesDir, run } from "./zig.mjs";

export const mediaDir = join(enginesDir, "media");
const configDir = join(mediaDir, "config");
const buildDir = join(mediaDir, "build");
const libraries = ["libavutil", "libavcodec", "libavformat", "libavfilter", "libswscale", "libswresample"];

/** The switches written by configure.sh (CONFIG_X / HAVE_X / ARCH_X that are "yes"). */
function readSwitches() {
  const switches = new Map();
  for (const line of readFileSync(join(configDir, "components.mak"), "utf8").split(/\r?\n/)) {
    const match = /^(!?)([A-Z0-9_]+)=yes$/.exec(line);
    // "!CONFIG_X=yes" means CONFIG_X is off; make files test both spellings.
    if (match) switches.set(match[1] + match[2], "yes");
  }
  return switches;
}

/**
 * Reads the object lists of one FFmpeg library Makefile the way make would for a static build
 * (OBJS, OBJS-yes, STLIBOBJS, STLIBOBJS-yes). Only the small part of make syntax these files
 * use is understood; anything else stops the build rather than guessing.
 */
function libraryObjects(library, switches) {
  const variables = new Map(switches);
  variables.set("SRC_PATH", ffmpegDir);
  variables.set("COMPAT_OBJS", ""); // configure found no missing libc functions to add.
  const lists = { OBJS: [], "OBJS-yes": [], STLIBOBJS: [], "STLIBOBJS-yes": [] };
  // $(NAME), $(NAME:a%b=c%d) and $(if $(NAME), text).
  const expand = (text) => text
    .replace(/\$\(([A-Za-z0-9_]+):([^=)]*)=([^)]*)\)/g, (_, name, from, to) => {
      const [prefix, suffix = ""] = from.split("%");
      return (variables.get(name) ?? "").split(/\s+/).filter(Boolean).map((word) =>
        word.startsWith(prefix) && word.endsWith(suffix)
          ? to.replace("%", word.slice(prefix.length, word.length - suffix.length)) : word).join(" ");
    })
    .replace(/\$\((!?[A-Za-z0-9_]+)\)/g, (_, name) => variables.get(name) ?? "")
    .replace(/\$\(if\s+([^,)]*),([^)]*)\)/g, (_, condition, then) => condition.trim() ? then : "");

  function read(file) {
    const text = readFileSync(file, "utf8").replace(/\\\r?\n/g, " ");
    const conditions = [];
    const active = () => conditions.every(Boolean);
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.replace(/#.*$/, "").trim();
      if (!line || raw.startsWith("\t")) continue;
      let match;
      if ((match = /^ifn?def\s+(\S+)$/.exec(line))) {
        const set = Boolean(variables.get(match[1]));
        conditions.push(line.startsWith("ifdef") ? set : !set);
      } else if (line === "else") {
        conditions.push(!conditions.pop());
      } else if (line === "endif") {
        conditions.pop();
      } else if (/^if/.test(line)) {
        throw new Error(`Unsupported condition in ${file}: ${line}`);
      } else if (!active()) {
        continue;
      } else if ((match = /^include\s+(.+)$/.exec(line))) {
        read(expand(match[1]));
      } else if (line.startsWith("-include")) {
        continue; // Processor-specific folders; this build has no assembly.
      } else if ((match = /^([A-Za-z0-9_\-$().]+)\s*(\+=|:=|=)\s*(.*)$/.exec(line))) {
        const name = expand(match[1]);
        const value = expand(match[3]);
        if (name in lists) {
          if (match[2] !== "+=") lists[name] = [];
          lists[name].push(...value.split(/\s+/).filter(Boolean));
        } else {
          variables.set(name, match[2] === "+=" ? `${variables.get(name) ?? ""} ${value}` : value);
        }
      }
    }
  }

  read(join(ffmpegDir, library, "Makefile"));
  const objects = new Set([...lists.OBJS, ...lists["OBJS-yes"], ...lists.STLIBOBJS, ...lists["STLIBOBJS-yes"]]);
  return [...objects].sort().map((object) => {
    const source = join(ffmpegDir, library, object.replace(/\.o$/, ".c"));
    if (!object.endsWith(".o") || !existsSync(source)) throw new Error(`No C source for ${library}/${object}`);
    return source;
  });
}

export function ffmpegSources() {
  const switches = readSwitches();
  return libraries.flatMap((library) => libraryObjects(library, switches));
}

// Values configure found for WASI's libc that the native (test) build cannot use.
const nativeOverrides = {
  HAVE_SYSCONF: 0, HAVE_STRERROR_R: 0, HAVE_MEMALIGN: 0, HAVE_POSIX_MEMALIGN: 0,
  HAVE_GMTIME_R: 0, HAVE_LOCALTIME_R: 0, HAVE_NANOSLEEP: 0,
  HAVE_FCNTL: 0, HAVE_LSTAT: 0, HAVE_USLEEP: 0, HAVE_GLOB: 0, HAVE_POLL_H: 0, HAVE_SYS_SELECT_H: 0,
  HAVE_SYS_UN_H: 0, HAVE_MPROTECT: 0, HAVE_REALPATH: 0, HAVE_IOCTL: 0, HAVE_STRUCT_STAT_ST_MTIM_TV_NSEC: 0,
  // Windows' C library declares _mkdir and _rmdir here (used by libavformat/os_support.h).
  ...(process.platform === "win32" ? { HAVE_DIRECT_H: 1 } : {}),
};

function nativeConfigDir() {
  const target = join(buildDir, "native-config");
  mkdirSync(target, { recursive: true });
  let config = readFileSync(join(configDir, "config.h"), "utf8");
  for (const [name, value] of Object.entries(nativeOverrides)) {
    config = config.replace(new RegExp(`^#define ${name} \\d+$`, "m"), `#define ${name} ${value}`);
  }
  const file = join(target, "config.h");
  if (!existsSync(file) || readFileSync(file, "utf8") !== config) writeFileSync(file, config);
  return target;
}

const definitions = [
  "-DHAVE_AV_CONFIG_H", "-D_ISOC11_SOURCE", "-D_FILE_OFFSET_BITS=64", "-D_LARGEFILE_SOURCE",
  "-D_POSIX_C_SOURCE=200112", "-D_XOPEN_SOURCE=600",
];
const quiet = [
  "-w", "-fno-math-errno", "-fno-signed-zeros", "-fomit-frame-pointer",
  "-Werror=implicit-function-declaration", "-Werror=return-type",
];

function includes(native) {
  return [
    ...(native ? ["-I", nativeConfigDir()] : []),
    "-I", configDir, "-I", ffmpegDir, "-I", join(ffmpegDir, "compat", "stdbit"),
  ];
}

export const mediaIncludes = (native) => includes(native);

function digest(parts) {
  const hash = createHash("sha256");
  for (const part of parts) hash.update(part).update("\0");
  return hash.digest("hex").slice(0, 12);
}

function configFiles() {
  return ["config.h", "config_components.h", "components.mak", "libavutil/avconfig.h"]
    .map((name) => readFileSync(join(configDir, name), "utf8"));
}

// Each file is compiled once into a cache folder keyed by the flags and configuration, one
// at a time so memory use stays low; later builds only link.
function compileAll(zig, label, target) {
  const native = label === "native";
  const flags = [...target, "-std=c17", ...quiet, ...definitions, ...includes(native)];
  const key = digest([label, ...flags, ...configFiles(), ...(native ? [JSON.stringify(nativeOverrides)] : [])]);
  const objects = [];
  for (const source of ffmpegSources()) {
    const name = relative(ffmpegDir, source).replace(/[\\/]/g, "_").replace(/\.c$/, "");
    const object = join(buildDir, `obj-${label}`, `${name}-${key}.o`);
    if (!existsSync(object) || statSync(object).mtimeMs < statSync(source).mtimeMs) {
      mkdirSync(dirname(object), { recursive: true });
      rmSync(object, { force: true });
      run(zig, ["cc", ...flags, "-c", source, "-o", object]);
    }
    objects.push(object);
  }
  return objects;
}

export const wasmTarget = ["-target", "wasm32-wasi", "-Os"];

export async function ffmpegWasmObjects(zig) {
  await fetchFfmpeg();
  return compileAll(zig, "wasm", wasmTarget);
}

export async function ffmpegNativeObjects(zig) {
  await fetchFfmpeg();
  return compileAll(zig, "native", ["-O2"]);
}

// The object list is too long for one Windows command line, so it goes in a file.
export function responseFile(objects, label) {
  const file = join(buildDir, `objects-${label}.txt`);
  writeFileSync(file, objects.map((object) => `"${object.replace(/\\/g, "/")}"`).join("\n") + "\n");
  return file;
}

export const mediaSource = join(mediaDir, "src", "alloo_media.c");
export const ownFlags = ["-std=c17", "-Wall", "-Wextra", "-Werror", "-isystem", configDir, "-isystem", ffmpegDir];
export const mediaExports = [
  "alloo_alloc", "alloo_free", "alloo_media_probe", "alloo_media_gif", "alloo_media_audio",
  "alloo_media_peaks", "alloo_media_text",
];

export async function buildMediaWasm(zig, output) {
  const objects = await ffmpegWasmObjects(zig);
  const own = join(buildDir, "alloo_media-wasm.o");
  run(zig, ["cc", ...wasmTarget, ...ownFlags, "-c", mediaSource, "-o", own]);
  run(zig, [
    "cc", ...wasmTarget, "-mexec-model=reactor", "-Wl,--export-memory", "-Wl,--strip-all",
    ...mediaExports.map((symbol) => `-Wl,--export=${symbol}`), "-Wl,-z,stack-size=1048576",
    own, `@${responseFile(objects, "wasm")}`, "-o", output,
  ]);
}
