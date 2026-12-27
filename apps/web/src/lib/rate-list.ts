import { formatRupees } from "./money";

export interface RateGroup {
  title: string;
  rows: [name: string, price: string][];
}

const amount = String.raw`\d+(?:,\d{2,3})*(?:\.\d+)?`;
const priceLine = new RegExp(
  String.raw`^(.*?)(?:\s+[-–—]\s*|\s*[:,\t]\s*|\s+|(?=₹))(?:₹\s*|Rs\.?\s*)?(${amount})(?:\s*[-–]\s*₹?\s*(${amount}))?(?:\s*(?:/-|रुपये))?(\s+[^\d\s][^\d]*|/[^\d\s][^\d]*)?$`,
  "i",
);

export function rateGroups(text: string): RateGroup[] {
  const groups: RateGroup[] = [];
  for (const raw of text.split(/\r\n?|\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const match = priceLine.exec(line);
    const name = match?.[1].trim();
    const value = Number(match?.[2].replaceAll(",", ""));
    if (!match || !name || !Number.isFinite(value * 100)) {
      groups.push({ title: line, rows: [] });
      continue;
    }
    const [, , first, last, suffix = ""] = match;
    const price = last ? `₹${first}-${last}` : formatRupees(value);
    if (!groups.length) groups.push({ title: "", rows: [] });
    groups[groups.length - 1].rows.push([name, price + suffix]);
  }
  return groups;
}
