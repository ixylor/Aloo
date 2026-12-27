import { setAction } from "../shared/file-steps";
import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { formatBytes } from "../../lib/format";
import type { InkOptions } from "../../lib/ink";
import { takeFile } from "../../lib/saved-data";
import { listenForImages } from "../shared/image-client";
import { imageDownloadLinks } from "../shared/image-downloads";
import { photoWorker } from "../shared/photo-worker";
import { cleanerLimits, ownSizes, signaturePresets, type CleanerRequest, type CleanerResult } from "./settings";

function element<T extends HTMLElement>(id: string) {
  return document.querySelector<T>(`#ink-${id}`)!;
}

const kind = element<HTMLSelectElement>("kind");
const strength = element<HTMLInputElement>("strength");
const color = element<HTMLSelectElement>("colour");
const cut = element<HTMLInputElement>("cut");
const turn = element<HTMLButtonElement>("turn");
const preset = element<HTMLSelectElement>("size");
const own = element("own");
const width = element<HTMLInputElement>("width");
const height = element<HTMLInputElement>("height");
const min = element<HTMLInputElement>("min");
const max = element<HTMLInputElement>("max");
const result = element("result");
const status = element("status");
const progress = element<HTMLProgressElement>("progress");
const before = element("before");
const after = element("after");
const beforeImage = before.querySelector("img")!;
const afterImage = after.querySelector("img")!;
const downloads = element("downloads");
const signatureOptions = [...preset.options].filter(({ value }) => value !== "own");
const ownOption = preset.options[preset.options.length - 1];

const worker = photoWorker(() => new Worker(new URL("../../workers/signature-cleaner.ts", import.meta.url), { type: "module" }));
const links = imageDownloadLinks();
let turns = 0;
let selectedSignatureSize = preset.value;
let mode: InkOptions["kind"] = "signature";
let picked = false;
let disposed = false;
let previewUrl: string | undefined;
let opening: AbortController | undefined;
let preparing: AbortController | undefined;

function request(): CleanerRequest {
  const size = signaturePresets.find(({ id }) => id === preset.value);
  return {
    kind: mode, strength: strength.valueAsNumber, color: color.value as InkOptions["color"],
    turns, cut: cut.checked,
    width: size?.widthPx ?? width.valueAsNumber,
    height: size?.heightPx ?? height.valueAsNumber,
    minKB: size?.minKB ?? (min.value === "" && !min.validity.badInput ? 0 : min.valueAsNumber),
    maxKB: size?.maxKB ?? max.valueAsNumber,
  };
}

function clearResult() {
  setAction();
  preparing?.abort();
  downloads.replaceChildren();
  afterImage.removeAttribute("src");
  links.reset();
  after.hidden = progress.hidden = true;
  delete result.dataset.state;
}

function clearPreview() {
  before.hidden = true;
  beforeImage.removeAttribute("src");
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = undefined;
}

function message(text: string, state?: "error" | "done") {
  result.hidden = false;
  status.textContent = text;
  if (state) result.dataset.state = state;
}

function refresh() {
  clearResult();
  own.hidden = preset.value !== "own";
  if (!previewUrl) return;
  const options = request();
  try {
    cleanerLimits(options);
  } catch (error) {
    return message((error as Error).message, "error");
  }
  setAction((signal) => prepare(options, signal));
}

async function prepare(options: CleanerRequest, stop: AbortSignal) {
  preparing = new AbortController();
  const { signal } = preparing;
  stop.addEventListener("abort", () => { preparing?.abort(); progress.hidden = true; }, { once: true });
  progress.value = 0;
  progress.hidden = false;
  try {
    const output = await runTask<CleanerResult | null>(worker.start(), "render", options, {
      signal, onProgress: (value) => { progress.value = value; },
    });
    if (signal.aborted) return;
    if (!output) return message("No ink found. Try a clearer photo or a lower cleaning strength.", "error");
    const name = options.kind === "thumb" ? "thumb-impression" : "signature";
    const jpg = links.add(output.jpg, `${name}.jpg`);
    const png = links.add(output.png, `${name}.png`);
    jpg.textContent = "Download JPG";
    png.textContent = "Download see-through PNG";
    downloads.append(jpg, png);
    afterImage.src = jpg.href;
    after.hidden = false;
    message(`${options.width} × ${options.height} px · ${formatBytes(output.jpg.size)}`, "done");
  } catch (error) {
    if (!signal.aborted) message((error as Error).message, "error");
  } finally {
    if (!signal.aborted) progress.hidden = true;
  }
}

async function open(file: File) {
  picked = true;
  opening?.abort();
  clearResult();
  clearPreview();
  turns = 0;
  turn.disabled = true;
  opening = new AbortController();
  const { signal } = opening;
  message(`Opening ${file.name}…`);
  try {
    const { blob } = await runTask<{ blob: Blob }>(worker.start(), "open", file, { signal });
    if (signal.aborted) return;
    previewUrl = URL.createObjectURL(blob);
    beforeImage.src = previewUrl;
    before.hidden = false;
    turn.disabled = false;
    refresh();
  } catch (error) {
    if (!signal.aborted) message((error as Error).message, "error");
  }
}

element("settings").addEventListener("input", (event) => {
  if (event.target === kind) {
    mode = kind.value as InkOptions["kind"];
    if (mode === "thumb") {
      selectedSignatureSize = preset.value;
      preset.replaceChildren(ownOption);
    } else {
      preset.prepend(...signatureOptions);
      preset.value = selectedSignatureSize;
    }
    width.value = String(ownSizes[mode].width);
    height.value = String(ownSizes[mode].height);
  }
  refresh();
});

turn.addEventListener("click", () => {
  turns = (turns + 1) % 4;
  refresh();
});

listenForImages((files) => { if (files[0]) void open(files[0]); });
takeFile("/signature-cleaner").then((incoming) => {
  if (incoming && !picked && !disposed) return open(incoming);
}).catch(() => {
  if (!picked && !disposed) message("Could not check for a file from the homepage. You can add it here.");
});

window.addEventListener("pagehide", (event) => {
  if (event.persisted) return;
  disposed = true;
  opening?.abort();
  clearResult();
  clearPreview();
  worker.stop();
});
