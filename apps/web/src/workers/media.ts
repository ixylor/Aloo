/// <reference lib="webworker" />

import { serveTasks } from "../../../../packages/worker-runtime/src/index";
import { createEngineLoader } from "../../../../packages/engine-loader/src/index";
import manifest from "../generated/wasm-manifest.json";
import type { AudioFormat, Dither, MediaEngine, MediaInfo } from "../../../../engines/media/js/media";

export interface ProbeRequest { file: File }
export interface GifRequest {
  file: File; start: number; end: number; width: number; fps: number; colors: number; dither: Dither;
}
export interface GifReply { blob: Blob; milliseconds: number }
export interface EstimateReply { bytes: number; sampled: number }
export interface AudioRequest {
  file: File; start: number; end: number; fadeIn: number; fadeOut: number; format: AudioFormat;
}
export interface AudioReply { blob: Blob; extension: string; milliseconds: number }
export interface PeaksRequest { file: File; count: number }

const worker = self as unknown as DedicatedWorkerGlobalScope;
const engines = createEngineLoader();
let blobSource: typeof import("../../../../engines/media/js/media").blobSource;
let types: Record<string, string> = {};
let extensions: Record<string, string> = {};

function loadEngine(signal: AbortSignal): Promise<MediaEngine> {
  return engines.load("media", async ({ signal }) => {
    const media = await import("../../../../engines/media/js/media");
    blobSource = media.blobSource;
    types = media.audioTypes;
    extensions = media.audioExtensions;
    const response = await fetch(manifest.media, { signal });
    if (!response.ok) throw new Error("The video and sound tool could not be loaded. Check your connection and try again.");
    return media.createMediaEngine(await response.arrayBuffer());
  }, { signal });
}

/** Seconds of the sample used to work out the GIF size. */
const sampleSeconds = 2;

serveTasks<{ probe: ProbeRequest; gif: GifRequest; estimate: GifRequest; audio: AudioRequest; peaks: PeaksRequest }>(worker, {
  async probe({ file }, { signal }): Promise<MediaInfo> {
    const engine = await loadEngine(signal);
    return engine.probe(blobSource(file));
  },

  async gif({ file, ...options }, { signal, progress }): Promise<GifReply> {
    const started = performance.now();
    const engine = await loadEngine(signal);
    const out = engine.gif(blobSource(file), options, progress);
    return { blob: new Blob(out.chunks(), { type: "image/gif" }), milliseconds: performance.now() - started };
  },

  /** Makes the first seconds of the GIF and scales its size up to the whole clip. */
  async estimate({ file, ...options }, { signal }): Promise<EstimateReply> {
    const engine = await loadEngine(signal);
    const end = Math.min(options.end, options.start + sampleSeconds);
    const out = engine.gif(blobSource(file), { ...options, end });
    const sampled = end - options.start;
    return { bytes: Math.round(out.size * (options.end - options.start) / sampled), sampled };
  },

  async audio({ file, format, ...options }, { signal, progress }): Promise<AudioReply> {
    const started = performance.now();
    const engine = await loadEngine(signal);
    const source = blobSource(file);
    const extension = format === "copy" ? engine.probe(source).copy : extensions[format];
    if (!extension) throw new Error("This sound can't be saved in its own format. Choose another format.");
    const out = engine.audio(source, { ...options, format }, progress);
    return {
      blob: new Blob(out.chunks(), { type: types[extension] ?? "application/octet-stream" }),
      extension, milliseconds: performance.now() - started,
    };
  },

  async peaks({ file, count }, { signal, progress, transfer }): Promise<Float32Array> {
    const engine = await loadEngine(signal);
    const peaks = engine.peaks(blobSource(file), count, progress);
    transfer(peaks.buffer);
    return peaks;
  },
});
