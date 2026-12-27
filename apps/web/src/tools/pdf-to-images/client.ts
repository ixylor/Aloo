import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { formatBytes } from "../../lib/format";
import { pageCount as pagesLabel } from "../../lib/pdf-pages";
import { asRenderError, pageCount, pdfRenderWorker, PdfRenderError, renderPage, stopPdfRenderWorker } from "../../lib/pdf-render-client";
import { choosePages, imageFormats, type ImageFormat } from "../../lib/pdf-to-images";
import { element, resultRow, seconds } from "../shared/pdf-client";
import { nameAndSize, onePdf } from "../shared/single-pdf";
import type { ConvertedImage, ConvertReply, ConvertRequest } from "../../workers/pdf-render";

/** Most bytes this page opens: the whole PDF is held in the engine's memory. */
const maxBytes = 500 * 1024 ** 2;
/** Pages shown as small previews (drawn only when scrolled into view). */
const maxPreviews = 300;

const info = document.querySelector<HTMLElement>("#pdf-file")!;
const options = document.querySelector<HTMLFieldSetElement>("#images-options")!;
const pagesInput = document.querySelector<HTMLInputElement>("#images-pages")!;
const formatChoice = document.querySelector<HTMLSelectElement>("#images-format")!;
const dpiChoice = document.querySelector<HTMLSelectElement>("#images-dpi")!;
const zipLabel = document.querySelector<HTMLElement>("#images-zip-label")!;
const zipChoice = document.querySelector<HTMLSelectElement>("#images-zip")!;
const go = document.querySelector<HTMLButtonElement>("#images-go")!;
const status = document.querySelector<HTMLElement>("#images-status")!;
const results = document.querySelector<HTMLElement>("#images-results")!;
const preview = document.querySelector<HTMLElement>("#images-preview")!;
const thumbs = document.querySelector<HTMLOListElement>("#images-thumbs")!;

let links: string[] = [];
let active: AbortController | undefined;
let previews: AbortController | undefined;
let observer: IntersectionObserver | undefined;

async function check(file: File) {
  if (file.size > maxBytes) throw new Error("This PDF is larger than 500 MB. Split it into smaller PDFs first.");
  try {
    return await pageCount(file);
  } catch (error) {
    if (error instanceof PdfRenderError && error.code === "password-needed") {
      throw new Error("This PDF has a password. Unlock it first with Unlock PDF, then add the unlocked copy here.");
    }
    throw error;
  }
}

function reset() {
  active?.abort();
  active = undefined;
  for (const url of links) URL.revokeObjectURL(url);
  links = [];
  results.hidden = true;
  results.replaceChildren();
}

function plan() {
  const chosen = pdf.current;
  if (!chosen) return { problem: "", quiet: true };
  return choosePages(pagesInput.value, chosen.found);
}

function update() {
  reset();
  const planned = plan();
  const many = "pages" in planned && planned.pages.length > 1;
  zipLabel.hidden = !many;
  status.textContent = "problem" in planned ? planned.problem
    : `This saves ${planned.pages.length} ${planned.pages.length === 1 ? "picture" : "pictures"}.`;
  go.disabled = !("pages" in planned);
}

/** Small page pictures, drawn one at a time as they scroll into view. */
function showPreviews(file: File | undefined, total: number) {
  previews?.abort();
  observer?.disconnect();
  thumbs.replaceChildren();
  preview.hidden = !file;
  if (!file) return;
  const controller = new AbortController();
  previews = controller;
  const waiting: { page: number; canvas: HTMLCanvasElement }[] = [];
  let drawing = false;

  async function drawNext() {
    if (drawing) return;
    drawing = true;
    try {
      for (let next = waiting.shift(); next && !controller.signal.aborted; next = waiting.shift()) {
        try {
          const bitmap = await renderPage(file!, next.page - 1, { width: 240, signal: controller.signal });
          next.canvas.width = bitmap.width;
          next.canvas.height = bitmap.height;
          next.canvas.getContext("bitmaprenderer")?.transferFromImageBitmap(bitmap);
        } catch {
          if (controller.signal.aborted) return;
          next.canvas.replaceWith(element("small", "Could not show this page"));
        }
      }
    } finally {
      drawing = false;
    }
  }

  observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      observer?.unobserve(entry.target);
      const item = entry.target as HTMLElement;
      waiting.push({ page: Number(item.dataset.page), canvas: item.querySelector("canvas")! });
    }
    void drawNext();
  }, { rootMargin: "200px" });

  for (let page = 1; page <= Math.min(total, maxPreviews); page++) {
    const item = element("li");
    item.dataset.page = String(page);
    const canvas = element("canvas");
    canvas.width = 120;
    canvas.height = 170;
    canvas.setAttribute("aria-label", `Page ${page}`);
    item.append(canvas, element("span", `Page ${page}`));
    thumbs.append(item);
    observer.observe(item);
  }
  if (total > maxPreviews) thumbs.append(element("li", `and ${total - maxPreviews} more pages`));
}

async function save() {
  const chosen = pdf.current;
  const planned = plan();
  if (!chosen || !("pages" in planned)) return;
  reset();
  const controller = new AbortController();
  active = controller;
  const format = formatChoice.value as ImageFormat;
  const dpi = Number(dpiChoice.value);
  const zip = planned.pages.length > 1 && zipChoice.value === "zip";
  const row = resultRow(results, `Drawing ${pagesLabel(planned.pages.length)} of ${chosen.file.name}…`, links, controller);
  const list = element("ol");
  go.disabled = true;
  try {
    const reply = await runTask<ConvertReply>(pdfRenderWorker(), "convert",
      { file: chosen.file, pages: planned.pages, format, dpi, zip } satisfies ConvertRequest, {
        signal: controller.signal,
        onProgress: (value) => { row.progress.value = value; },
        onEvent: (value) => {
          const image = value as ConvertedImage;
          const item = element("li");
          item.append(row.link(image.name, image.blob),
            element("small", `${image.width} × ${image.height} px · ${formatBytes(image.blob.size)}`));
          list.append(item);
          if (!list.isConnected) row.row.append(list);
        },
      });
    row.row.dataset.state = "done";
    row.progress.remove();
    const line = row.row.querySelector("p")!;
    if ("zip" in reply) {
      line.replaceChildren(element("strong", reply.name),
        ` · ${reply.files} ${imageFormats[format].label} pictures · ${formatBytes(reply.zip.size)} · made in ${seconds(reply.milliseconds)} s`);
      row.row.append(row.link(reply.name, reply.zip));
    } else {
      line.replaceChildren(element("strong", `${reply.files} ${reply.files === 1 ? "picture" : "pictures"}`),
        ` · ${dpi} DPI · made in ${seconds(reply.milliseconds)} s`);
    }
  } catch (error) {
    if (!controller.signal.aborted) row.fail(asRenderError(error));
  } finally {
    if (active === controller) active = undefined;
    go.disabled = !("pages" in plan());
  }
}

const pdf = onePdf("/pdf-to-images", info, {
  reading: "counting pages…",
  check,
  show: (file, pages) => nameAndSize(file, pagesLabel(pages)),
  onChange: (picked) => {
    update();
    showPreviews(picked?.file, picked?.found ?? 0);
  },
});

options.addEventListener("input", update);
go.addEventListener("click", () => void save());
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) {
    reset();
    previews?.abort();
    stopPdfRenderWorker();
  }
});
update();
