import { a4 } from "../../lib/labels";
import { contactText, qrPath } from "../../lib/qr";
import { cardLines, cardProblem, cardSheet, cardSizes } from "../../lib/visiting-cards";
import { fitPoints } from "../shared/fit-points";

const form = document.querySelector<HTMLFormElement>(".visiting-options")!;
const field = <T extends HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement = HTMLInputElement>(name: string) =>
  form.elements.namedItem(name) as T;
const find = <T extends HTMLElement = HTMLElement>(selector: string) => form.querySelector<T>(selector)!;
const preview = find("[data-card-preview]");
const frame = find(".visiting-preview-frame");
const pages = document.querySelector<HTMLElement>("[data-visiting-pages]")!;
const count = find("[data-card-count]");
const message = find("[data-card-message]");
const codeMessage = find("[data-code-message]");
const logoMessage = find("[data-logo-message]");
const print = find<HTMLButtonElement>("[data-print-visiting]");
const removeLogo = find<HTMLButtonElement>("[data-remove-logo]");
const logoInput = field("logo");
const size = () => cardSizes.find(({ id }) => id === field("size").value) ?? cardSizes[0];

let logoUrl: string | undefined;
let logo: HTMLImageElement | undefined;
let checkingLogo = false;
let revision = 0;
let cachedCode: { text: string; request: Promise<SVGSVGElement | undefined> } | undefined;

const pageRule = new CSSStyleSheet();
pageRule.replaceSync("@page { size: A4; margin: 0; }");
document.adoptedStyleSheets.push(pageRule);

function scalePreview() {
  const width = size().width * 96 / 25.4;
  preview.style.setProperty("--card-scale", String(Math.min(1, frame.getBoundingClientRect().width / width)));
}
new ResizeObserver(scalePreview).observe(frame);

function textLine(value: string, className?: string) {
  const line = document.createElement("div");
  line.dir = "auto";
  line.textContent = value;
  if (className) line.className = className;
  return line;
}

async function drawCode(text: string) {
  const { loadQrEngine } = await import("../qr-code-generator/engine");
  const engine = await loadQrEngine();
  const code = engine.encode(text, "low");
  if (!code) return;

  const ns = "http://www.w3.org/2000/svg";
  const full = code.size + 8;
  const svg = document.createElementNS(ns, "svg");
  svg.classList.add("visiting-code");
  svg.setAttribute("viewBox", `0 0 ${full} ${full}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "Contact code");
  const background = document.createElementNS(ns, "rect");
  background.setAttribute("width", String(full));
  background.setAttribute("height", String(full));
  background.setAttribute("fill", "white");
  const modules = document.createElementNS(ns, "path");
  modules.setAttribute("d", qrPath(code.size, code.modules));
  modules.setAttribute("fill", "black");
  svg.append(background, modules);
  return svg;
}

async function contactCode(text: string) {
  const pending = cachedCode?.text === text ? cachedCode : { text, request: drawCode(text) };
  cachedCode = pending;
  try {
    return await pending.request;
  } catch (error) {
    if (cachedCode === pending) cachedCode = undefined;
    throw error;
  }
}

async function update() {
  const current = ++revision;
  print.disabled = true;
  pages.hidden = true;
  pages.replaceChildren();
  codeMessage.textContent = "";

  const { width, height } = size();
  frame.style.setProperty("--card-width", `${width}mm`);
  frame.style.setProperty("--card-ratio", `${width} / ${height}`);
  preview.style.setProperty("--card-width", `${width}mm`);
  preview.style.setProperty("--card-height", `${height}mm`);
  preview.dataset.design = field("design").value;
  preview.dataset.colour = field("colour").value;
  scalePreview();

  const details = {
    name: field("name").value, work: field("work").value, shop: field("shop").value,
    phone: field("phone").value, phone2: field("phone2").value, email: field("email").value,
    website: field("website").value, address: field("address").value,
  };
  const { name, work, shop, contact } = cardLines(details);
  const text = document.createElement("div");
  text.className = "visiting-text";
  if (name || shop) text.append(textLine(name || shop, "visiting-name"));
  if (work) text.append(textLine(work));
  if (name && shop) text.append(textLine(shop));
  if (contact.length) {
    const contactBlock = document.createElement("div");
    contactBlock.className = "visiting-contact";
    contactBlock.append(...contact.map((line) => textLine(line)));
    text.append(contactBlock);
  }
  const graphics = document.createElement("div");
  graphics.className = "visiting-graphics";
  if (logo) graphics.append(logo.cloneNode(true));
  const wantsCode = field("code").checked;
  // Fewer details make larger squares, which scan better from a small printed card.
  const codeText = wantsCode ? contactText({ ...details, name: name || shop, organisation: shop, title: work, address: "" }) : "";
  if (!codeText) cachedCode = undefined;
  if (codeText) {
    const space = document.createElement("div");
    space.className = "visiting-code";
    graphics.append(space);
  }
  preview.replaceChildren(text);
  if (graphics.childElementCount) preview.append(graphics);
  const setPoints = (points: number) => preview.style.setProperty("--card-points", `${points}pt`);
  const fit = fitPoints(9, 5.5, (points) => {
    setPoints(points);
    return preview.scrollHeight <= preview.clientHeight && preview.scrollWidth <= preview.clientWidth;
  });
  setPoints(fit.points);
  if (!fit.fits) preview.replaceChildren();

  const sheets = field("sheets");
  const validSheets = sheets.validity.valid;
  const total = sheets.valueAsNumber;
  count.textContent = validSheets ? `${total * 10} cards on ${total} ${total === 1 ? "sheet" : "sheets"}` : "";
  const problem = cardProblem(details);
  message.textContent = !fit.fits ? "There is too much text for this card."
    : !validSheets ? "Enter a whole number from 1 to 20 for Sheets." : problem;

  if (wantsCode && !codeText) {
    codeMessage.textContent = "Enter a name or shop name and a phone number or email to add a contact code.";
    return;
  }
  if (!fit.fits) return;
  if (codeText) {
    try {
      const code = await contactCode(codeText);
      if (current !== revision) return;
      if (!code) {
        codeMessage.textContent = "There is too much text for the contact code. Shorten your details or turn off the code.";
        return;
      }
      graphics.lastElementChild!.replaceWith(code);
    } catch {
      if (current === revision) codeMessage.textContent = "The contact code could not be made. Try again or turn off the code.";
      return;
    }
  }
  print.disabled = Boolean(problem) || !validSheets || checkingLogo;
  pages.hidden = print.disabled;
}

async function changeLogo(file?: File) {
  if (logoUrl) URL.revokeObjectURL(logoUrl);
  logoUrl = undefined;
  logo = undefined;
  checkingLogo = false;
  logoMessage.textContent = "";
  removeLogo.hidden = !file;
  if (file && ["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    const url = URL.createObjectURL(file);
    logoUrl = url;
    checkingLogo = true;
    const image = new Image();
    image.className = "visiting-logo";
    image.alt = "Logo";
    image.src = url;
    void update();
    try {
      await image.decode();
      if (logoUrl !== url) return;
      logo = image;
    } catch {
      if (logoUrl !== url) return;
      URL.revokeObjectURL(url);
      logoUrl = undefined;
      logoMessage.textContent = "This picture could not be opened. Try another JPG, PNG or WebP.";
    }
    checkingLogo = false;
  } else if (file) {
    logoMessage.textContent = "Choose a JPG, PNG or WebP picture for your logo.";
  }
  void update();
}

function place(element: HTMLElement, x: number, y: number) {
  element.style.left = `${x}mm`;
  element.style.top = `${y}mm`;
}

function cuttingMarks(sheet: HTMLElement, left: number, top: number, width: number, height: number) {
  function mark(axis: string, x: number, y: number) {
    const line = document.createElement("div");
    line.className = "visiting-mark";
    line.dataset.axis = axis;
    place(line, x, y);
    sheet.append(line);
  }
  for (let column = 0; column <= 2; column++) {
    const x = left + column * width;
    mark("vertical", x, top - 4);
    mark("vertical", x, a4.height - top + 1);
  }
  for (let row = 0; row <= 5; row++) {
    const y = top + row * height;
    mark("horizontal", left - 4, y);
    mark("horizontal", a4.width - left + 1, y);
  }
}

function preparePrint() {
  if (print.disabled || pages.firstElementChild) return;
  const cardSize = size();
  const positions = cardSheet(cardSize);
  const sheet = document.createElement("div");
  sheet.className = "visiting-page";
  for (const { x, y } of positions) {
    const card = preview.cloneNode(true) as HTMLElement;
    delete card.dataset.cardPreview;
    card.dataset.printCard = "";
    place(card, x, y);
    sheet.append(card);
  }
  if (field("marks").checked) cuttingMarks(sheet, positions[0].x, positions[0].y, cardSize.width, cardSize.height);
  for (let i = 0; i < field("sheets").valueAsNumber; i++) pages.append(sheet.cloneNode(true));
}

form.addEventListener("input", (event) => { if (event.target !== logoInput) void update(); });
logoInput.addEventListener("change", () => void changeLogo(logoInput.files?.[0]));
removeLogo.addEventListener("click", () => {
  logoInput.value = "";
  void changeLogo();
});
// Enter in a box must not open the print window.
form.addEventListener("submit", (event) => event.preventDefault());
print.addEventListener("click", () => {
  preparePrint();
  window.print();
});
window.addEventListener("beforeprint", preparePrint);
void update();
