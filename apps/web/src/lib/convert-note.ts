import { formatBytes } from "./format";

const reasons: Record<string, string> = {
  png: "PNG keeps every detail, so it is often bigger.",
};

/** Plain-words note for a converted file that ended up larger than the original. */
export function sizeNote(originalBytes: number, newBytes: number, extension: string): string {
  if (newBytes <= originalBytes) return "";
  const reason = reasons[extension] ?? "Saving a picture again in another format can make it bigger.";
  return `Larger than the original (${formatBytes(originalBytes)} → ${formatBytes(newBytes)}). ${reason}`;
}
