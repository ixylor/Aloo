import { describe, it, expect, beforeAll } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import {
  bytesSource, createMediaEngine, MediaError, mediaStatus, OutputParts, type MediaEngine, type MediaSource,
} from "../../engines/media/js/media";
import {
  baseName, clampRange, engineFormat, formatChoices, formatTime, gifName, gifProblem, gifSize, parseTime, trimmedName,
  type ProbeInfo,
} from "../../apps/web/src/lib/media";
import { makeGif, makeWav, rms, wavSamples } from "./media-fixtures";

const WASM = "engines/media/build/media.wasm";
let engine: MediaEngine;

beforeAll(async () => {
  expect(existsSync(WASM), "run `pnpm build:wasm` first").toBe(true);
  engine = await createMediaEngine(readFileSync(WASM));
});

/** A source that counts what is read. */
function counted(bytes: Uint8Array) {
  const source = bytesSource(bytes);
  const stats = { read: 0, largest: 0 };
  const wrapped: MediaSource = {
    size: source.size,
    read(offset, length) {
      stats.read += length;
      stats.largest = Math.max(stats.largest, length);
      return source.read(offset, length);
    },
  };
  return { source: wrapped, stats };
}

function status(run: () => unknown) {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(MediaError);
    return (error as MediaError).status;
  }
  return mediaStatus.ok;
}

describe("media engine (FFmpeg, through the wrapper)", () => {
  it("describes a WAV file", () => {
    const info = engine.probe(bytesSource(makeWav(2.5)));
    expect(info.container).toBe("wav");
    expect(info.duration).toBeCloseTo(2.5, 2);
    expect(info.video).toBeNull();
    expect(info.audio).toMatchObject({ codec: "pcm_s16le", decodable: true, rate: 44100, channels: 2, bits: 16 });
    expect(info.copy).toBeNull();
  });

  it("cuts a WAV to the exact sample, with fades", () => {
    const wav = makeWav(4);
    const cut = engine.audio(bytesSource(wav), { start: 1, end: 2.5, format: "wav" }).bytes();
    expect(wavSamples(cut).length).toBe(66150);
    const faded = wavSamples(engine.audio(bytesSource(wav), { start: 0.5, end: 3.5, fadeIn: 1, fadeOut: 1, format: "wav" }).bytes());
    expect(faded.length).toBe(132300);
    expect(rms(faded, 0, 2205)).toBeLessThan(0.02);
    expect(rms(faded, 61740, 8820)).toBeGreaterThan(0.34);
    expect(rms(faded, faded.length - 2205, 2205)).toBeLessThan(0.02);
  });

  it("saves FLAC, M4A and Opus, and cuts M4A and Opus again without re-encoding", () => {
    const wav = makeWav(4);
    for (const [format, codec, copy] of [["flac", "flac", null], ["aac", "aac", "m4a"], ["opus", "opus", "opus"]] as const) {
      const made = engine.audio(bytesSource(wav), { start: 0.25, end: 3.25, fadeIn: 0.5, format }).bytes();
      const info = engine.probe(bytesSource(made));
      expect(info.audio?.codec).toBe(codec);
      expect(info.duration).toBeGreaterThan(2.92);
      expect(info.duration).toBeLessThan(3.08);
      expect(info.copy).toBe(copy);
      if (copy) {
        const again = engine.audio(bytesSource(made), { start: 1, end: 2, format: "copy" }).bytes();
        const cut = engine.probe(bytesSource(again));
        expect(cut.audio?.codec).toBe(codec);
        expect(Math.abs(cut.duration - 1)).toBeLessThan(0.12);
        expect(again.length).toBeLessThan(made.length / 2);
      } else {
        expect(status(() => engine.audio(bytesSource(made), { start: 1, end: 2, format: "copy" }))).toBe(mediaStatus.argument);
      }
    }
  });

  it("reads only a small part of a long file to copy a short piece", () => {
    const long = engine.audio(bytesSource(makeWav(120, { rate: 22050, channels: 1, level: () => 0.3 })),
      { start: 0, end: 120, format: "aac" }).bytes();
    const { source, stats } = counted(long);
    const piece = engine.audio(source, { start: 60, end: 62, format: "copy" }).bytes();
    expect(stats.read).toBeLessThan(long.length / 2);
    expect(stats.largest).toBeLessThanOrEqual(65536);
    expect(Math.abs(engine.probe(bytesSource(piece)).duration - 2)).toBeLessThan(0.12);
  });

  it("draws waveform peaks over the whole sound", () => {
    const peaks = engine.peaks(bytesSource(makeWav(2, { rate: 8000, level: (t) => (t < 1 ? 0.1 : 0.8) })), 4);
    expect(peaks.length).toBe(8);
    for (const slot of [0, 1]) expect(peaks[2 * slot + 1]).toBeCloseTo(0.1, 1);
    for (const slot of [2, 3]) expect(peaks[2 * slot + 1]).toBeCloseTo(0.8, 1);
    for (const slot of [0, 1, 2, 3]) expect(peaks[2 * slot]).toBeCloseTo(-peaks[2 * slot + 1], 1);
    expect(status(() => engine.peaks(bytesSource(makeWav(1)), 0))).toBe(mediaStatus.argument);
  });

  it("makes a GIF of part of a video at the chosen width and speed", () => {
    const input = makeGif(160, 120, 30);
    const video = engine.probe(bytesSource(input)).video!;
    expect(video).toMatchObject({ codec: "gif", width: 160, height: 120, rotation: 0 });
    const gif = engine.gif(bytesSource(input), { start: 0.5, end: 2.5, width: 80, fps: 5, colors: 64 }).bytes();
    expect(new TextDecoder().decode(gif.subarray(0, 6))).toBe("GIF89a");
    expect([gif[6] | gif[7] << 8, gif[8] | gif[9] << 8]).toEqual([80, 60]);
    const made = engine.probe(bytesSource(gif));
    expect(made.video?.fps).toBeCloseTo(5, 2);
    expect(Math.abs(made.duration - 2)).toBeLessThan(0.25);
    // Never wider than the video.
    const full = engine.gif(bytesSource(input), { start: 0, end: 1, width: 1000, fps: 10, dither: "none" }).bytes();
    expect([full[6], full[8]]).toEqual([160, 120]);
  });

  it("reports progress", () => {
    const seen: number[] = [];
    engine.audio(bytesSource(makeWav(3)), { start: 0, end: 3, format: "flac" }, (value) => seen.push(value));
    expect(seen.length).toBeGreaterThan(2);
    expect(seen.every((value, i) => value >= 0 && value <= 1 && (i === 0 || value >= seen[i - 1]))).toBe(true);
  });

  it("says plainly what is wrong", () => {
    const junk = new TextEncoder().encode("this is not a media file at all, just some words in a row");
    expect(status(() => engine.probe(bytesSource(junk)))).toBe(mediaStatus.unsupported);
    expect(new MediaError(mediaStatus.unsupported).message).toMatch(/can't be opened/);
    const wav = makeWav(1);
    expect(status(() => engine.gif(bytesSource(wav), { start: 0, end: 1, width: 100, fps: 10 }))).toBe(mediaStatus.noVideo);
    expect(new MediaError(mediaStatus.noVideo).message).toBe("This file has no video.");
    expect(status(() => engine.audio(bytesSource(makeGif(16, 16, 2)), { start: 0, end: 0.1, format: "wav" }))).toBe(mediaStatus.noAudio);
    expect(status(() => engine.audio(bytesSource(wav), { start: 1, end: 0.5, format: "wav" }))).toBe(mediaStatus.argument);
    expect(status(() => engine.audio(bytesSource(wav), { start: 0, end: 1, fadeIn: 0.7, fadeOut: 0.7, format: "wav" }))).toBe(mediaStatus.argument);
    expect(status(() => engine.gif(bytesSource(makeGif(16, 16, 2)), { start: 0, end: 1, width: 8, fps: 10 }))).toBe(mediaStatus.argument);
    const failing: MediaSource = { size: wav.length, read: () => { throw new Error("gone"); } };
    expect(status(() => engine.probe(failing))).toBe(mediaStatus.input);
    // Every cut-off length of a WAV header gives a status, never a crash.
    for (let length = 0; length < 60; length++) {
      const code = status(() => engine.audio(bytesSource(wav.subarray(0, length)), { start: 0, end: 1, format: "wav" }));
      expect(code).toBeLessThanOrEqual(0);
      expect(code).toBeGreaterThanOrEqual(mediaStatus.input);
    }
    // Still works afterwards.
    expect(engine.probe(bytesSource(wav)).audio?.codec).toBe("pcm_s16le");
  });

  it("does not grow its memory over many rounds", () => {
    const wav = makeWav(2);
    engine.audio(bytesSource(wav), { start: 0, end: 1, format: "aac" });
    const before = engine.memoryBytes();
    for (let i = 0; i < 40; i++) engine.audio(bytesSource(wav), { start: 0.1, end: 1.5, format: "aac" });
    expect(engine.memoryBytes()).toBe(before);
  });
});

describe("output parts", () => {
  it("assembles writes by offset, including going back to patch a header", () => {
    const out = new OutputParts();
    out.write(0, new Uint8Array([1, 2, 3, 4]));
    out.write(4, new Uint8Array([5, 6]));
    out.write(1, new Uint8Array([9, 9, 9, 9]));
    out.write(8, new Uint8Array([7]));
    expect(Array.from(out.bytes())).toEqual([1, 9, 9, 9, 9, 6, 0, 0, 7]);
    out.write(5, new Uint8Array([8, 8, 8, 8, 8]));
    expect(Array.from(out.bytes())).toEqual([1, 9, 9, 9, 9, 8, 8, 8, 8, 8]);
    expect(out.size).toBe(10);
    expect(out.chunks().reduce((sum, chunk) => sum + chunk.length, 0)).toBe(10);
  });
});

describe("media page helpers", () => {
  const audioInfo = (codec: string, copy: string | null): ProbeInfo => ({
    container: "x", duration: 10, video: null, copy,
    audio: { codec, decodable: true, rate: 44100, channels: 2, bits: 16, duration: 10 },
  });

  it("formats and reads times", () => {
    expect(formatTime(75.25)).toBe("1:15.3");
    expect(formatTime(3725)).toBe("1:02:05.0");
    expect(formatTime(-1)).toBe("0:00.0");
    expect(parseTime("75.2")).toBe(75.2);
    expect(parseTime("1:15.5")).toBe(75.5);
    expect(parseTime("1:02:05")).toBe(3725);
    expect(parseTime("1,5")).toBe(1.5);
    for (const bad of ["", "a", "1:2:3:4", "1.5:20", "-3"]) expect(parseTime(bad)).toBeNull();
  });

  it("keeps ranges inside the file", () => {
    expect(clampRange(-5, 50, 10)).toEqual({ start: 0, end: 10 });
    expect(clampRange(9.99, 5, 10)).toEqual({ start: 9.9, end: 10 });
    expect(clampRange(2, 3, 10)).toEqual({ start: 2, end: 3 });
  });

  it("sizes GIFs and refuses too many frames", () => {
    const video = { codec: "h264", decodable: true, width: 1920, height: 1080, fps: 30, rotation: 0, duration: 10 };
    expect(gifSize(video, 480)).toEqual({ width: 480, height: 270 });
    expect(gifSize({ ...video, rotation: 90 }, 480)).toEqual({ width: 480, height: 853 });
    expect(gifSize(video, 5000)).toEqual({ width: 1920, height: 1080 });
    expect(gifProblem(480, 270, 15, 10)).toBeNull();
    expect(gifProblem(480, 270, 15, 61)).toMatch(/60 seconds/);
    expect(gifProblem(1920, 1080, 25, 30)).toMatch(/too many frames/);
  });

  it("names results", () => {
    expect(baseName("holiday.clip.mp4")).toBe("holiday.clip");
    expect(gifName("holiday.mp4")).toBe("holiday.gif");
    expect(trimmedName("song.mp3", "mp3")).toBe("song-trimmed.mp3");
    expect(trimmedName(".hidden", "wav")).toBe(".hidden-trimmed.wav");
  });

  it("offers 'same as the original' only when it can be kept", () => {
    const mp3 = audioInfo("mp3", "mp3");
    expect(formatChoices(mp3, false)[0]).toEqual({ value: "same", label: "Same as the original (MP3, no quality loss)" });
    expect(engineFormat(mp3, "same", false)).toBe("copy");
    // MP3 cannot be made again, so with fades there is no "same".
    expect(formatChoices(mp3, true).map((c) => c.value)).toEqual(["wav", "flac", "aac", "opus"]);
    expect(engineFormat(mp3, "same", true)).toBeNull();
    const m4a = audioInfo("aac", "m4a");
    expect(engineFormat(m4a, "same", true)).toBe("aac");
    expect(formatChoices(m4a, true)[0].label).toBe("Same as the original (M4A)");
    const wav = audioInfo("pcm_s16le", null);
    expect(engineFormat(wav, "same", false)).toBe("wav");
    expect(engineFormat(audioInfo("flac", null), "same", true)).toBe("flac");
    expect(engineFormat(wav, "opus", false)).toBe("opus");
  });
});
