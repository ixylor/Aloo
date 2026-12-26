/** What the binary engine found at the start of a file. */
export interface DetectedType {
  ext: string;
  mime: string;
  label: string;
}

export interface FileVerdict {
  /** match: the name fits. mismatch: the name says another known type. missing: no extension.
   * other: an extension this page doesn't know, left alone. unknown: the type wasn't found. */
  state: "match" | "mismatch" | "missing" | "other" | "unknown";
  /** The name's extension in lower case, without the dot, or "". */
  nameExt: string;
  /** One plain sentence about the name. Empty when the name fits. */
  message: string;
  /** What to do about it. */
  hint: string;
  /** The same name with the usual extension, when it is safe to offer a download. */
  rename?: string;
  /** The file is a program: opening it runs it. */
  program: boolean;
}

/** Other extensions that are fine for each detected type. */
const alsoFine: Record<string, string[]> = {
  jpg: ["jpeg", "jpe", "jfif", "pjpeg", "pjp"],
  tif: ["tiff"],
  ico: ["cur"],
  heic: ["heif", "hif"],
  heif: ["heic", "hif"],
  avif: ["avifs"],
  mp4: ["m4v", "m4a", "m4p", "mpeg4"],
  m4v: ["mp4"],
  m4a: ["mp4", "m4p", "aac"],
  m4b: ["m4a", "mp4"],
  "3gp": ["3gpp", "3g2"],
  "3g2": ["3gp", "3gpp2"],
  mov: ["qt"],
  mkv: ["mka", "mk3d", "mks"],
  webm: ["weba", "mkv"],
  ogg: ["oga", "ogx", "spx"],
  opus: ["ogg", "oga"],
  ogv: ["ogg"],
  mid: ["midi", "kar"],
  gz: ["tgz", "gzip"],
  bz2: ["tbz", "tbz2", "bzip2"],
  xz: ["txz"],
  zip: ["jar", "apk", "aab", "xpi", "ipa", "cbz", "whl", "nupkg", "vsix", "kmz", "3mf", "crx", "war", "ear", "appx", "msix"],
  docx: ["docm", "dotx", "dotm"],
  xlsx: ["xlsm", "xltx", "xltm", "xlam"],
  pptx: ["pptm", "ppsx", "ppsm", "potx", "potm"],
  doc: ["dot", "wps"],
  xls: ["xlt", "xla"],
  ppt: ["pps", "pot"],
  cfb: ["doc", "dot", "xls", "xlt", "ppt", "pps", "msi", "msp", "msg", "pub", "vsd", "mpp", "db"],
  odt: ["ott"],
  ods: ["ots"],
  odp: ["otp"],
  rtf: ["doc", "wri"],
  exe: ["dll", "sys", "scr", "com", "cpl", "ocx", "efi", "mui", "drv", "ax"],
  sqlite: ["sqlite3", "db", "db3", "sqlitedb"],
  xml: ["svg", "plist", "rss", "atom", "xsd", "xsl", "xslt", "kml", "gpx", "xaml", "config", "resx", "csproj"],
  rar: ["cbr"],
  "7z": ["cb7"],
  tar: ["cbt"],
  iso: ["img"],
  txt: ["text", "log", "md", "markdown", "csv", "tsv", "json", "yaml", "yml", "html", "htm", "svg", "xml", "ini", "cfg", "conf"],
  html: ["htm", "xhtml", "shtml", "txt"],
  svg: ["xml", "txt"],
  json: ["txt", "map", "geojson", "webmanifest", "jsonc", "ipynb"],
  csv: ["tsv", "tab", "txt"],
  yaml: ["yml", "txt"],
  ttf: ["otf"],
  otf: ["ttf"],
  ttc: ["otc"],
};

/** Extensions for types the engine can find. A name ending in one of these is a clear claim
 * about the type; any other ending is left alone. */
const known = new Set([
  "png", "jpg", "gif", "webp", "bmp", "ico", "tif", "avif", "heic", "heif", "jxl", "psd", "pdf",
  "zip", "gz", "7z", "rar", "bz2", "xz", "tar", "iso", "mp4", "m4v", "m4a", "m4b", "3gp", "mov",
  "avi", "mkv", "webm", "wav", "mp3", "aac", "flac", "ogg", "opus", "ogv", "mid", "exe", "sqlite",
  "docx", "xlsx", "pptx", "doc", "xls", "ppt", "odt", "ods", "odp", "epub", "rtf", "xml", "txt",
  "woff", "woff2", "wasm", "jpeg", "tiff", "midi", "dll", "msi", "svg", "html", "htm", "json",
  "csv", "tsv", "yaml", "yml", "ttf", "otf", "ttc",
]);

/** Text files can have almost any ending. */
const textLike = new Set(["txt", "xml", "svg", "html", "json", "csv", "yaml"]);
/** Opening one of these runs it. */
const programs = new Set(["exe", "elf", "macho", "wasm"]);
/** One usual extension can't be named, so a new name is not offered. */
const noRename = new Set(["cfb", "elf", "macho", ...programs]);

export function extensionOf(name: string) {
  const match = /(?<=[^.])\.([a-z\d]{1,10})$/i.exec(name);
  return match ? match[1].toLowerCase() : "";
}

/** The name with its extension swapped for (or given) `ext`. */
export function withExtension(name: string, ext: string) {
  const current = extensionOf(name);
  const base = current ? name.slice(0, -current.length - 1) : name;
  return `${base || "file"}.${ext}`;
}

/** "a PNG image", "an MP4 video", "a bitmap image", "JSON data": the label as it reads in a
 * sentence. */
export function withArticle(label: string) {
  if (/ data$/.test(label)) return label;
  const generic = /^(Bitmap|Icon|Text|Rich|Older|Web|Disc|Linux|Mac|Font)\b/.test(label);
  const phrase = generic ? label[0].toLowerCase() + label.slice(1) : label;
  const an = /^([aeiou]|MP\d|M4|SQL|XML|XZ|SVG|HTML)/i.test(phrase);
  return `${an ? "an" : "a"} ${phrase}`;
}

function accepts(type: DetectedType, ext: string) {
  if (ext === type.ext || alsoFine[type.ext]?.includes(ext)) return true;
  // Plain text can be saved under nearly any name, as long as it doesn't claim a binary type.
  return textLike.has(type.ext) && !known.has(ext);
}

/** Compares the name with what the file really is, in plain words. */
export function judgeName(name: string, type: DetectedType | null): FileVerdict {
  const nameExt = extensionOf(name);
  if (!type) {
    return {
      state: "unknown", nameExt, program: false,
      message: "Alloo doesn't recognise this kind of file. It may be plain text or a rare format.",
      hint: nameExt ? `Try opening it with the app you would use for .${nameExt} files.` : "Try opening it with a text editor.",
    };
  }
  const program = programs.has(type.ext);
  const usual = type.ext === "cfb" ? "doc, .xls or .ppt" : type.ext;
  const what = withArticle(type.label);
  const careful = program ? " Only open it if you trust where it came from." : "";
  const rename = noRename.has(type.ext) ? undefined : withExtension(name, type.ext);
  if (nameExt && accepts(type, nameExt)) {
    return { state: "match", nameExt, program, message: "", hint: program ? `This is a program.${careful}` : "" };
  }
  if (!nameExt) {
    return {
      state: "missing", nameExt, program, rename,
      message: `This file is ${what}, but its name has no extension.`,
      hint: rename ? `Add .${usual} to the end of its name so apps know how to open it.${careful}` : `Files like this usually end in .${usual}.${careful}`,
    };
  }
  if (!known.has(nameExt) && !program) {
    return {
      state: "other", nameExt, program,
      message: `This file is ${what}. Files like this usually end in .${usual}, not .${nameExt}.`,
      hint: "If an app can't open it, try renaming it to end in ." + usual + ".",
      rename,
    };
  }
  return {
    state: "mismatch", nameExt, program, rename,
    message: `This file is ${what}, but its name ends in .${nameExt} — the extension doesn't match.`,
    hint: program
      ? `Be careful: it is a program, not ${withArticle(nameExt.toUpperCase() + " file")}.${careful}`
      : `Rename it to end in .${usual} so it opens in the right app.`,
  };
}

/** The first bytes as spaced hex, e.g. "68 65 6c 6c 6f". */
export function hexBytes(bytes: Uint8Array, count = 16) {
  return Array.from(bytes.subarray(0, count), (byte) => byte.toString(16).padStart(2, "0")).join(" ");
}
