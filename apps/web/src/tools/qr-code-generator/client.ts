import { contactText, emailText, phoneText, qrPath, qrSvg, upiText, wifiText, type WifiSecurity } from "../../lib/qr";
import { formatRupees } from "../../lib/money";
import { save } from "../../lib/save";
import type { Ecc, QrCode, QrEngine } from "../../../../../engines/qr/js/qr";

const $ = <T extends Element>(selector: string) => document.querySelector<T>(selector)!;
const form = $<HTMLFormElement>("#qr-form");
const fields = $<HTMLElement>("#qr-fields");
const panels = new Map(Array.from(fields.querySelectorAll<HTMLElement>(".panel"), (panel) => [panel.dataset.mode!, panel] as const));
const value = (selector: string) => $<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(selector).value;
const status = $<HTMLElement>("#qr-status");
const result = $<HTMLElement>("#qr-result");
const svg = $<SVGSVGElement>("#qr-svg");
const path = svg.querySelector("path")!;
const card = $<HTMLElement>("[data-print-card]");
const printSvg = card.querySelector("svg")!;
const cardTitle = $<HTMLInputElement>("#qr-card-title");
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
    case "upi": {
      const id = value("#qr-upi-id").trim();
      const name = value("#qr-upi-name").trim();
      if (!id && !name) return "";
      return upiText({ id, name, amount: value("#qr-upi-amount"), note: value("#qr-upi-note") });
    }
    case "contact": return contactText({
      name: value("#qr-contact-name"), phone: value("#qr-contact-phone"), email: value("#qr-contact-email"),
      organisation: value("#qr-contact-company"), address: value("#qr-contact-address"),
    });
    default: return value("#qr-text");
  }
}

const emptyMessage: Record<string, string> = {
  text: "Type something to make a QR code.",
  wifi: "Type the network name to make a QR code.",
  phone: "Type a phone number to make a QR code.",
  email: "Type an email address to make a QR code.",
  upi: "Type the UPI ID and name to make a QR code.",
  contact: "Type a name and a phone number or email to make a QR code.",
};

function showStatus(message: string, error = false) {
  status.textContent = message;
  if (error) status.dataset.state = "error";
  else delete status.dataset.state;
}

async function update() {
  const current = ++run;
  code = null;
  result.hidden = card.hidden = true;
  let text: string;
  try {
    text = content();
  } catch (error) {
    showStatus((error as Error).message, true);
    return;
  }
  if (!text) {
    showStatus(emptyMessage[mode()]);
    return;
  }
  // The engine is fetched the first time there is something to encode.
  const loading = engine ??= import("./engine").then(({ loadQrEngine }) => loadQrEngine());
  let qr: QrEngine;
  try {
    qr = await loading;
  } catch {
    if (engine === loading) engine = undefined;
    if (current === run) showStatus("The QR maker could not be loaded. Check your connection and try again.", true);
    return;
  }
  if (current !== run) return;
  code = qr.encode(text, value("#qr-ecc") as Ecc);
  if (!code) {
    showStatus("This is too much for one QR code. Make it shorter, or choose a lower error correction.", true);
    return;
  }
  const full = code.size + border * 2;
  const viewBox = `0 0 ${full} ${full}`;
  const drawing = qrPath(code.size, code.modules, border);
  svg.setAttribute("viewBox", viewBox);
  path.setAttribute("d", drawing);
  printSvg.setAttribute("viewBox", viewBox);
  printSvg.querySelector("path")!.setAttribute("d", drawing);
  updateCardTitle();
  if (mode() === "upi") {
    printText("#qr-print-id", value("#qr-upi-id").trim());
    const amount = value("#qr-upi-amount").trim();
    printText("#qr-print-amount", amount ? formatRupees(Number(amount.replaceAll(",", ""))) : "");
    printText("#qr-print-note", value("#qr-upi-note").trim());
  }
  result.hidden = card.hidden = false;
  showStatus(`QR code ready: ${code.size} × ${code.size} squares.`);
}

function printText(selector: string, text: string) {
  const element = $<HTMLElement>(selector);
  element.textContent = text;
  element.hidden = !text;
}

function updateCardTitle() {
  printText("#qr-print-title", (mode() === "upi" ? value("#qr-upi-name") : cardTitle.value).trim());
}

function showFields() {
  const selected = mode();
  const panel = panels.get(selected)!;
  panel.hidden = false;
  fields.replaceChildren(panel);
  $<HTMLElement>("#qr-payment-tip").hidden = $<HTMLElement>("#qr-print-payment").hidden = selected !== "upi";
  $<HTMLElement>("#qr-title-field").hidden = selected === "upi";
}

$("#qr-print").addEventListener("click", () => {
  if (code) window.print();
});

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
    showFields();
    void update();
  });
}
form.addEventListener("input", (event) => {
  if (event.target === cardTitle) updateCardTitle();
  else if ((event.target as HTMLInputElement).name !== "qr-mode") void update();
});
form.addEventListener("submit", (event) => event.preventDefault());
// Text kept by the browser after going back shows its code; an empty page loads nothing.
showFields();
void update();
