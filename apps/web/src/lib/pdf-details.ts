/** Plain-words labels for the details saved inside a PDF (see engines/pdfedit details()). */

export interface PdfDetailsFound {
  info: { key: string; value: string }[];
  xmpBytes: number | null;
  pieceInfo: boolean;
  thumbnails: number;
}

const labels: Record<string, string> = {
  Title: "Title", Author: "Author", Subject: "Subject", Keywords: "Keywords",
  Creator: "Made with", Producer: "PDF made by", CreationDate: "Created", ModDate: "Last changed",
  Trapped: "Print setting (Trapped)",
};

/** "D:20240115093000+05'30'" → "2024-01-15 09:30 (+05:30)"; anything else is returned as it is. */
export function pdfDate(value: string) {
  const match = /^(?:D:)?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?(Z|[+-]\d{2}'?\d{2}'?)?/.exec(value.trim());
  if (!match) return value;
  const [, year, month = "01", day = "01", hour, minute = "00", , zone] = match;
  let text = `${year}-${month}-${day}`;
  if (hour) text += ` ${hour}:${minute}`;
  if (zone && hour) text += zone === "Z" ? " (UTC)" : ` (${zone.replace(/'/g, "").replace(/^([+-]\d{2})(\d{2})$/, "$1:$2")})`;
  return text;
}

/** One line per detail found, for the list shown before removing them. */
export function detailLines(found: PdfDetailsFound) {
  const lines = found.info.map(({ key, value }) => ({
    label: labels[key] ?? key,
    value: key === "CreationDate" || key === "ModDate" ? pdfDate(value) : value || "(empty)",
  }));
  if (found.xmpBytes !== null) {
    lines.push({ label: "Hidden document details (XMP)", value: `${Math.max(1, Math.round(found.xmpBytes / 1024))} KB` });
  }
  if (found.pieceInfo) lines.push({ label: "Private data from the app that made it", value: "yes" });
  return lines;
}
