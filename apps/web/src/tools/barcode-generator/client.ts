import { barcodeDrawing, barcodeFont, barcodeScale, barcodeSvg, makeBarcode, type Barcode, type BarcodeKind } from "../../lib/barcode";
import { save } from "../../lib/save";

const $ = <T extends Element>(selector: string) => document.querySelector<T>(selector)!;
const form = $<HTMLFormElement>("#barcode-form");
const kind = $<HTMLSelectElement>("#barcode-kind");
const input = $<HTMLInputElement>("#barcode-text");
const showText = $<HTMLInputElement>("#barcode-show-text");
const status = $<HTMLElement>("#barcode-status");
const result = $<HTMLElement>("#barcode-result");
const svg = $<SVGSVGElement>("#barcode-svg");

const ns = "http://www.w3.org/2000/svg";
const background = document.createElementNS(ns, "rect");
background.setAttribute("width", "100%");
background.setAttribute("height", "100%");
background.setAttribute("fill", "#fff");
const bars = document.createElementNS(ns, "path");
bars.setAttribute("fill", "#000");
bars.setAttribute("shape-rendering", "crispEdges");
const label = document.createElementNS(ns, "text");
label.setAttribute("fill", "#000");
label.setAttribute("font-family", barcodeFont);
label.setAttribute("text-anchor", "middle");
label.setAttributeNS("http://www.w3.org/XML/1998/namespace", "xml:space", "preserve");
svg.append(background, bars, label);

let code: Barcode | undefined;

function showStatus(message: string, error = false) {
  status.textContent = message;
  if (error) status.dataset.state = "error";
  else delete status.dataset.state;
}

function update() {
  const value = input.value;
  const next = value ? makeBarcode(kind.value as BarcodeKind, value) : undefined;
  if (!next?.ok) {
    code = undefined;
    result.hidden = true;
    showStatus(next?.message ?? "Type something to make a barcode.", Boolean(next));
    return;
  }

  code = next;
  const { width, height, path, baseline, fontSize } = barcodeDrawing(code, showText.checked);
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("width", String(width * barcodeScale));
  svg.setAttribute("height", String(height * barcodeScale));
  bars.setAttribute("d", path);
  label.setAttribute("x", String(width / 2));
  label.setAttribute("y", String(baseline));
  label.setAttribute("font-size", String(fontSize));
  label.textContent = showText.checked ? code.text : "";
  result.hidden = false;
  const digits = value.replace(/[\s-]/g, "");
  showStatus(code.kind !== "code128" && digits.length < code.text.length
    ? `Barcode ready. The last digit was added: ${code.text}.`
    : "Barcode ready.");
}

$("#barcode-download-svg").addEventListener("click", () => {
  if (code) save(new Blob([barcodeSvg(code, showText.checked)], { type: "image/svg+xml" }), "barcode.svg");
});

$("#barcode-download-png").addEventListener("click", () => {
  if (!code) return;
  const { width, height, path, baseline, fontSize } = barcodeDrawing(code, showText.checked);
  const scale = Math.min(8, Math.floor(4096 / width));
  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = height * scale;
  const context = canvas.getContext("2d");
  const failed = () => showStatus("The PNG could not be saved. Try downloading the SVG.", true);
  if (!context) {
    failed();
    return;
  }
  context.imageSmoothingEnabled = false;
  context.scale(scale, scale);
  context.fillStyle = "#fff";
  context.fillRect(0, 0, width, height);
  context.fillStyle = "#000";
  context.fill(new Path2D(path));
  if (showText.checked) {
    context.font = `${fontSize}px ${barcodeFont}`;
    context.textAlign = "center";
    context.fillText(code.text, width / 2, baseline, code.modules.length);
  }
  canvas.toBlob((blob) => {
    if (blob) save(blob, "barcode.png");
    else failed();
  }, "image/png");
});

form.addEventListener("input", update);
form.addEventListener("submit", (event) => event.preventDefault());
update();
