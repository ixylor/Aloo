// What goes inside a QR code for each kind of content, and drawing the code as SVG.

export type WifiSecurity = "WPA" | "WEP" | "nopass";

/** Backslash-escapes the characters the Wi-Fi QR format treats as special. */
const escapeWifi = (value: string) => value.replace(/([\\;,:"])/g, "\\$1");

/** The text phone cameras read as "join this Wi-Fi network". */
export function wifiText(network: string, password: string, security: WifiSecurity, hidden = false) {
  const parts = [`WIFI:T:${security}`, `S:${escapeWifi(network)}`];
  if (security !== "nopass") parts.push(`P:${escapeWifi(password)}`);
  if (hidden) parts.push("H:true");
  return parts.join(";") + ";;";
}

/** A tel: link; keeps digits, a leading +, and the * # keys. */
export function phoneText(number: string) {
  const trimmed = number.trim();
  const digits = trimmed.replace(/[^\d*#]/g, "");
  return digits ? `tel:${trimmed.startsWith("+") ? "+" : ""}${digits}` : "";
}

/** A mailto: link with an optional subject and message. */
export function emailText(to: string, subject = "", body = "") {
  const address = to.trim();
  if (!address) return "";
  const query = [["subject", subject], ["body", body]]
    .filter(([, value]) => value)
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`);
  return `mailto:${encodeURI(address)}${query.length ? "?" + query.join("&") : ""}`;
}

type UpiDetails = { id: string; name: string; amount?: string; note?: string };

const rupeeAmount = /^(?:(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.\d{1,2})?|\.\d{1,2})$/;

export function upiProblem({ id, name, amount }: UpiDetails) {
  const address = id.trim();
  if (address && !/^[a-z0-9._-]+@[a-z0-9]+$/i.test(address)) {
    return "Check the UPI ID. It looks like name@bank.";
  }
  if (!address || !name.trim()) return "Type the UPI ID and name to make a QR code.";
  const entered = amount?.trim();
  if (entered) {
    const rupees = Number(entered.replaceAll(",", ""));
    if (!rupeeAmount.test(entered) || rupees < 0.01 || rupees > 10_000_000) {
      return "Enter an amount from ₹0.01 to ₹1 crore, with up to two decimal places.";
    }
  }
  return "";
}

const encodeUpi = (value: string) => encodeURIComponent(value.toWellFormed())
  .replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);

export function upiText(details: UpiDetails) {
  const problem = upiProblem(details);
  if (problem) throw new Error(problem);
  const address = encodeUpi(details.id.trim()).replace("%40", "@");
  const parts = [`pa=${address}`, `pn=${encodeUpi(details.name.trim())}`];
  const amount = details.amount?.trim();
  if (amount) parts.push(`am=${Number(amount.replaceAll(",", "")).toFixed(2)}`);
  parts.push("cu=INR");
  const note = details.note?.trim();
  if (note) parts.push(`tn=${encodeUpi(note)}`);
  return `upi://pay?${parts.join("&")}`;
}

type ContactDetails = {
  name: string;
  phone?: string;
  phone2?: string;
  email?: string;
  organisation?: string;
  title?: string;
  website?: string;
  address?: string;
};

const escapeVCard = (value: string) => value.replace(/([\\;,])/g, "\\$1").replace(/\r\n|\r|\n/g, "\\n");

export function contactText({ name, phone, phone2, email, organisation, title, website, address }: ContactDetails) {
  const fullName = name.trim();
  const number = phoneText(phone ?? "").slice(4);
  const secondNumber = phoneText(phone2 ?? "").slice(4);
  const mailbox = email?.trim();
  if (!fullName || (!number && !secondNumber && !mailbox)) return "";

  const person = escapeVCard(fullName);
  const lines = ["BEGIN:VCARD", "VERSION:3.0", `N:;${person};;;`, `FN:${person}`];
  if (organisation?.trim()) lines.push(`ORG:${escapeVCard(organisation.trim())}`);
  if (title?.trim()) lines.push(`TITLE:${escapeVCard(title.trim())}`);
  if (number) lines.push(`TEL;TYPE=CELL:${number}`);
  if (secondNumber && secondNumber !== number) lines.push(`TEL;TYPE=CELL:${secondNumber}`);
  if (mailbox) lines.push(`EMAIL:${escapeVCard(mailbox)}`);
  if (website?.trim()) lines.push(`URL:${escapeVCard(website.trim())}`);
  if (address?.trim()) lines.push(`ADR:;;${escapeVCard(address.trim())};;;;`);
  lines.push("END:VCARD");
  return lines.join("\r\n");
}

/** Path data for the dark modules, one unit per module, offset by the quiet-zone border. */
export function qrPath(size: number, modules: ArrayLike<number>, border = 4) {
  let path = "";
  for (let y = 0; y < size; y++) {
    let x = 0;
    while (x < size) {
      if (!modules[y * size + x]) { x++; continue; }
      const start = x;
      while (x < size && modules[y * size + x]) x++;
      path += `M${start + border} ${y + border}h${x - start}v1h${start - x}z`;
    }
  }
  return path;
}

/** A complete, standalone SVG file for the code: black on white with a 4-module border. */
export function qrSvg(size: number, modules: ArrayLike<number>, border = 4) {
  const full = size + border * 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${full} ${full}" width="${full * 8}" height="${full * 8}" shape-rendering="crispEdges">`
    + `<rect width="${full}" height="${full}" fill="#fff"/><path fill="#000" d="${qrPath(size, modules, border)}"/></svg>`;
}
