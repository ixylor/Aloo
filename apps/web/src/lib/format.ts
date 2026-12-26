const units = ["B", "KB", "MB", "GB", "TB", "PB"];

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  let unit = 0;
  while (bytes >= 1024 && unit < units.length - 1) {
    bytes /= 1024;
    unit++;
  }
  return `${Number(bytes.toFixed(unit ? 2 : 0))} ${units[unit]}`;
}

export function parseSize(input: string): number | null {
  const match = /^(\d+(?:\.\d+)?|\.\d+)\s*([kmgtp]?b?)$/i.exec(input.trim());
  if (!match) return null;
  const prefix = match[2].toLowerCase().replace(/b$/, "");
  const bytes = Math.round(Number(match[1]) * 1024 ** (" kmgtp".indexOf(prefix || " ")));
  return Number.isSafeInteger(bytes) && bytes >= 0 ? bytes : null;
}
