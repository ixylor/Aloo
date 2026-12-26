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
