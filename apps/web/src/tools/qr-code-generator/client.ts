import { emailText, phoneText, qrPath, qrSvg, wifiText, type WifiSecurity } from "../../lib/qr";
import type { Ecc, QrCode, QrEngine } from "../../../../../engines/qr/js/qr";

const $ = <T extends Element>(selector: string) => document.querySelector<T>(selector)!;
const form = $<HTMLFormElement>("#qr-form");
const value = (selector: string) => $<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(selector).value;
const status = $<HTMLElement>("#qr-status");
const result = $<HTMLElement>("#qr-result");
const svg = $<SVGSVGElement>("#qr-svg");
const path = svg.querySelector("path")!;
const border = 4;

let engine: Promise<QrEngine> | undefined;
let code: QrCode | null = null;
let run = 0;

const mode = () => form.querySelector<HTMLInputElement>("input[name=qr-mode]:checked")!.value;

/** The text that goes inside the code for the chosen mode. */
function content() {
  switch (mode()) {
    case "wifi": return value("#qr-ssid") ? wifiText(value("#qr-ssid"), value("#qr-wifi-password"),
      value("#qr-security") as WifiSecurity, $<HTMLInputElement>("#qr-hidden").checked) : "";
    case "phone": return phoneText(value("#qr-phone"));
    case "email": return emailText(value("#qr-email"), value("#qr-subject"), value("#qr-body"));
    default: return value("#qr-text");
  }
}

const emptyMessage: Record<string, string> = {
  text: "Type something to make a QR code.",
  wifi: "Type the network name to make a QR code.",
  phone: "Type a phone number to make a QR code.",
  email: "Type an email address to make a QR code.",
};

function showStatus(message: string, error = false) {
  status.textContent = message;
  if (error) status.dataset.state = "error";
  else delete status.dataset.state;
}

async function update() {
  const current = ++run;
  const text = content();
  if (!text) {
    code = null;
    result.hidden = true;
    showStatus(emptyMessage[mode()]);
    return;
  }
  // The engine is fetched the first time there is something to encode.
  engine ??= import("./engine").then(({ loadQrEngine }) => loadQrEngine());
  let qr: QrEngine;
  try {
    qr = await engine;
  } catch {
    engine = undefined;
    showStatus("The QR maker could not be loaded. Check your connection and try again.", true);
    return;
  }
  if (current !== run) return;
  code = qr.encode(text, value("#qr-ecc") as Ecc);
  if (!code) {
    result.hidden = true;
    showStatus("This is too much for one QR code. Make it shorter, or choose a lower error correction.", true);
    return;
  }
  const full = code.size + border * 2;
  svg.setAttribute("viewBox", `0 0 ${full} ${full}`);
  path.setAttribute("d", qrPath(code.size, code.modules, border));
  result.hidden = false;
  showStatus(`QR code ready: ${code.size} × ${code.size} squares.`);
}

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

$("#qr-download-svg").addEventListener("click", () => {
  if (code) save(new Blob([qrSvg(code.size, code.modules, border)], { type: "image/svg+xml" }), "qr-code.svg");
});

$("#qr-download-png").addEventListener("click", () => {
  if (!code) return;
  const pixels = 1024;
  const full = code.size + border * 2;
  const scale = Math.floor(pixels / full);
  const offset = Math.floor((pixels - scale * full) / 2) + border * scale;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = pixels;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#fff";
  context.fillRect(0, 0, pixels, pixels);
  context.fillStyle = "#000";
  for (let y = 0; y < code.size; y++) {
    for (let x = 0; x < code.size; x++) {
      if (code.modules[y * code.size + x]) context.fillRect(offset + x * scale, offset + y * scale, scale, scale);
    }
  }
  canvas.toBlob((blob) => { if (blob) save(blob, "qr-code.png"); }, "image/png");
});

for (const radio of form.querySelectorAll<HTMLInputElement>("input[name=qr-mode]")) {
  radio.addEventListener("change", () => {
    for (const panel of form.querySelectorAll<HTMLElement>(".panel")) panel.hidden = panel.dataset.mode !== radio.value;
    void update();
  });
}
form.addEventListener("input", (event) => {
  if ((event.target as HTMLInputElement).name !== "qr-mode") void update();
});
form.addEventListener("submit", (event) => event.preventDefault());
// Text kept by the browser after going back shows its code; an empty page loads nothing.
if (content()) void update();
