import { labelSheets } from "./labels";

export interface CardDetails {
  name?: string;
  work?: string;
  shop?: string;
  phone?: string;
  phone2?: string;
  email?: string;
  website?: string;
  address?: string;
}

export function cardLines(details: CardDetails) {
  const name = details.name?.trim() ?? "";
  const work = details.work?.trim() ?? "";
  const shop = details.shop?.trim() ?? "";
  const phones = [details.phone, details.phone2].map((value) => value?.trim()).filter(Boolean).join(" / ");
  const address = details.address?.split(/\r\n?|\n/).map((line) => line.trim()).filter(Boolean).join(", ");
  const contact = [phones, details.email?.trim(), details.website?.trim(), address]
    .filter((line): line is string => Boolean(line));
  return { name, work, shop, contact };
}

export function cardProblem({ name, shop }: CardDetails) {
  return name?.trim() || shop?.trim() ? "" : "Enter your name or shop name to print.";
}

export const cardSizes = [
  { id: "89x51", width: 89, height: 51, name: "89 × 51 mm (3.5 × 2 inches)" },
  { id: "90x54", width: 90, height: 54, name: "90 × 54 mm" },
];

export function cardSheet(size: { width: number; height: number }) {
  return labelSheets(10, { ...size, columns: 2, rows: 5, gapX: 0, gapY: 0 }, {})[0];
}
