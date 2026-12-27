/** Pure helpers for Video to GIF and Trim audio (no engine code). */

export type SavedFormat = "same" | "wav" | "flac" | "aac" | "opus";
export type EngineFormat = "copy" | "wav" | "flac" | "aac" | "opus";

/** What the engine reported about a file (see engines/media/js/media.ts). */
export interface ProbeInfo {
  container: string;
  duration: number;
  video: { codec: string; decodable: boolean; width: number; height: number; fps: number; rotation: number; duration: number } | null;
  audio: { codec: string; decodable: boolean; rate: number; channels: number; bits: number; duration: number } | null;
  copy: string | null;
}

/** Longest GIF and the memory its frames may use while the colours are worked out. */
export const maxGifSeconds = 60;
export const maxGifFrameBytes = 384 * 1024 * 1024;

/** 75.25 -> "1:15.3"; 3725 -> "1:02:05.0". */
export function formatTime(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
  const tenths = Math.round(seconds * 10);
  const s = (tenths % 600) / 10, m = Math.floor(tenths / 600) % 60, h = Math.floor(tenths / 36000);
  const sec = s.toFixed(1).padStart(4, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

/** Reads "75.2", "1:15.2" or "1:02:05"; null if it is not a time. */
export function parseTime(text: string): number | null {
  const parts = text.trim().replace(",", ".").split(":");
  if (!parts.length || parts.length > 3 || parts.some((part) => !/^\d+(\.\d+)?$/.test(part))) return null;
  if (parts.slice(0, -1).some((part) => part.includes("."))) return null;
  const value = parts.reduce((total, part) => total * 60 + Number(part), 0);
  return Number.isFinite(value) ? value : null;
}

/** Keeps start and end inside [0, duration] with end after start by at least `minimum`. */
export function clampRange(start: number, end: number, duration: number, minimum = 0.1) {
  const length = Math.max(minimum, duration);
  const s = Math.min(Math.max(0, start), Math.max(0, length - minimum));
  const e = Math.min(Math.max(s + minimum, end), length);
  return { start: s, end: e };
}

/** The GIF's height for a width, keeping the picture's shape (turned phone videos included). */
export function gifSize(video: NonNullable<ProbeInfo["video"]>, width: number) {
  const turned = video.rotation === 90 || video.rotation === 270;
  const w = turned ? video.height : video.width, h = turned ? video.width : video.height;
  const out = Math.min(Math.round(width), w);
  return { width: out, height: Math.max(1, Math.round(h * out / w)) };
}

/** Why these settings are too much for a GIF, or null if they are fine. */
export function gifProblem(width: number, height: number, fps: number, seconds: number) {
  if (seconds > maxGifSeconds) return `Choose up to ${maxGifSeconds} seconds for one GIF.`;
  if (width * height * 4 * Math.ceil(fps * seconds) > maxGifFrameBytes) {
    return "That is too many frames for one GIF. Choose a shorter part, a smaller width or fewer frames a second.";
  }
  return null;
}

export function baseName(name: string) {
  const dot = name.lastIndexOf(".");
  return (dot > 0 ? name.slice(0, dot) : name) || "file";
}

export const gifName = (name: string) => `${baseName(name)}.gif`;
export const trimmedName = (name: string, extension: string) => `${baseName(name)}-trimmed.${extension}`;

const labels: Record<Exclude<SavedFormat, "same">, string> = {
  wav: "WAV (largest, plays everywhere)",
  flac: "FLAC (smaller, no quality loss)",
  aac: "M4A (small, plays on phones)",
  opus: "Opus (smallest)",
};

/** Which saved format the original maps to when it is cut with fades (re-encoded). */
function ownFormat(info: ProbeInfo): Exclude<SavedFormat, "same"> | null {
  const codec = info.audio?.codec ?? "";
  if (codec.startsWith("pcm_")) return "wav";
  if (codec === "flac") return "flac";
  if (codec === "aac") return "aac";
  if (codec === "opus") return "opus";
  return null;
}

/**
 * The formats offered for a file. "same" keeps the original's format: copied untouched when
 * there are no fades, or made again in the same format (WAV, FLAC, M4A, Opus) when there are.
 */
export function formatChoices(info: ProbeInfo, fades: boolean) {
  const own = ownFormat(info);
  const copy = !fades && info.copy !== null;
  const same = copy || own !== null;
  const ext = copy ? info.copy! : own ? { wav: "wav", flac: "flac", aac: "m4a", opus: "opus" }[own] : "";
  const choices: { value: SavedFormat; label: string }[] = [];
  if (same) choices.push({ value: "same", label: `Same as the original (${ext.toUpperCase()}${copy ? ", no quality loss" : ""})` });
  for (const value of ["wav", "flac", "aac", "opus"] as const) choices.push({ value, label: labels[value] });
  return choices;
}

/** The engine format for a saved format; null when "same" is not possible. */
export function engineFormat(info: ProbeInfo, saved: SavedFormat, fades: boolean): EngineFormat | null {
  if (saved !== "same") return saved;
  if (!fades && info.copy !== null) return "copy";
  return ownFormat(info);
}
