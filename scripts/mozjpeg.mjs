import { join } from "node:path";
import { mozjpegDir } from "./fetch-mozjpeg.mjs";
import { enginesDir } from "./zig.mjs";

// Portable libjpeg API sources from MozJPEG's build list.
export const jpegSources = `
  jcapimin jcapistd jccoefct jccolor jcdctmgr jchuff jcext jcinit jcmainct
  jcmarker jcmaster jcomapi jcparam jcphuff jcprepct jcsample jctrans
  jdapimin jdapistd jdatadst jdatasrc jdcoefct jdcolor jddctmgr jdhuff jdinput
  jdmainct jdmarker jdmaster jdmerge jdphuff jdpostct jdsample
  jdtrans jerror jfdctflt jfdctfst jfdctint jidctflt jidctfst
  jidctint jidctred jquant1 jquant2 jutils jmemmgr jmemnobs jsimd_none
`.trim().split(/\s+/).map((name) => join(mozjpegDir, name + ".c"));

export const jpegIncludes = ["-I", join(enginesDir, "image", "config"), "-I", mozjpegDir];

// Upstream implements some common interfaces with unused arguments.
export const jpegWarnings = ["-Wno-unused-parameter", "-Wno-sign-compare"];
