import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { formatBytes } from "../../lib/format";
import {
  baseName, editedName, everyN, everyPage, keepPages, maxParts, pageCount, parseRanges, partName, removePages,
} from "../../lib/pdf-pages";
import { element, pdfWorker, resultRow, seconds, stopPdfWorker } from "../shared/pdf-client";
import { singlePdf } from "../shared/single-pdf";
import type { PagesRequest, PdfReply, SplitReply, SplitRequest } from "../../workers/pdfedit";

const info = document.querySelector<HTMLElement>("#pdf-file")!;
const options = document.querySelector<HTMLFieldSetElement>("#split-options")!;
const every = document.querySelector<HTMLInputElement>("#split-every")!;
const rangesInput = document.querySelector<HTMLInputElement>("#split-ranges")!;
const rangesLabel = document.querySelector<HTMLElement>("#split-ranges-label")!;
const zipLabel = document.querySelector<HTMLElement>("#split-zip-label")!;
const zipChoice = document.querySelector<HTMLSelectElement>("#split-zip")!;
const go = document.querySelector<HTMLButtonElement>("#split-go")!;
const status = document.querySelector<HTMLElement>("#split-status")!;
const results = document.querySelector<HTMLElement>("#split-results")!;

type Plan =
  | { kind: "parts"; parts: { name: string; pages: number[] }[] }
  | { kind: "one"; name: string; pages: number[] }
  | { problem: string; quiet?: boolean };

let links: string[] = [];
let active: AbortController | undefined;

const mode = () => document.querySelector<HTMLInputElement>("input[name=split-mode]:checked")!.value;

function reset() {
  active?.abort();
  active = undefined;
  for (const url of links) URL.revokeObjectURL(url);
  links = [];
  results.hidden = true;
  results.replaceChildren();
}

function plan(): Plan {
  const chosen = pdf.current;
  if (!chosen) return { problem: "", quiet: true };
  const { file, pages: total } = chosen;
  const chosenMode = mode();
  let groups: number[][];
  if (chosenMode === "each") groups = everyPage(total);
  else if (chosenMode === "every") {
    const size = Number(every.value);
    if (!Number.isInteger(size) || size < 1) return { problem: "Type how many pages go in each PDF." };
    groups = everyN(total, size);
  } else {
    if (!rangesInput.value.trim()) return { problem: "Type the pages, like 1-3, 5, 8-.", quiet: true };
    const ranges = parseRanges(rangesInput.value, total);
    if ("problem" in ranges) return ranges;
    if (chosenMode === "keep") return { kind: "one", name: editedName(file.name, "pages"), pages: keepPages(ranges.groups) };
    if (chosenMode === "remove") {
      const left = removePages(ranges.groups, total);
      if (!left.length) return { problem: "That removes every page. Leave at least one." };
      return { kind: "one", name: editedName(file.name, "edited"), pages: left };
    }
    groups = ranges.groups;
  }
  if (groups.length > maxParts) return { problem: `That makes more than ${maxParts} PDFs. Put more pages in each.` };
  const taken = new Set<string>();
  return {
    kind: "parts",
    parts: groups.map((pages) => {
      let name = partName(file.name, pages);
      for (let copy = 2; taken.has(name); copy++) name = partName(file.name, pages).replace(/\.pdf$/, `-${copy}.pdf`);
      taken.add(name);
      return { name, pages };
    }),
  };
}

function update() {
  reset();
  const chosenMode = mode();
  rangesLabel.hidden = !["ranges", "keep", "remove"].includes(chosenMode);
  every.disabled = chosenMode !== "every";
  const planned = plan();
  zipLabel.hidden = !("kind" in planned && planned.kind === "parts" && planned.parts.length > 1);
  status.textContent = "problem" in planned ? (planned.quiet ? "" : planned.problem)
    : planned.kind === "one" ? `The new PDF will have ${pageCount(planned.pages.length)}.`
      : `This makes ${planned.parts.length} ${planned.parts.length === 1 ? "PDF" : "PDFs"}.`;
  go.disabled = "problem" in planned;
}

function showParts(row: ReturnType<typeof resultRow>, reply: Extract<SplitReply, { parts: unknown }>) {
  row.row.dataset.state = "done";
  const line = row.row.querySelector("p")!;
  line.replaceChildren(element("strong", `${reply.parts.length} PDFs`), ` · made in ${seconds(reply.milliseconds)} s`);
  row.progress.remove();
  const list = element("ol");
  for (const part of reply.parts) {
    const item = element("li");
    item.append(row.link(part.name, part.blob), element("small", `${pageCount(part.pages)} · ${formatBytes(part.blob.size)}`));
    list.append(item);
  }
  row.row.append(list);
}

async function split() {
  const chosen = pdf.current;
  const planned = plan();
  if (!chosen || "problem" in planned) return;
  reset();
  const controller = new AbortController();
  active = controller;
  const row = resultRow(results, `Splitting ${chosen.file.name}…`, links, controller);
  go.disabled = true;
  const onProgress = (value: number) => { row.progress.value = value; };
  try {
    if (planned.kind === "one") {
      const reply = await runTask<PdfReply>(pdfWorker(), "pages",
        { file: chosen.file, pages: planned.pages } satisfies PagesRequest, { signal: controller.signal, onProgress });
      row.done(planned.name, reply.blob, reply.pages, reply.milliseconds);
    } else {
      const zip = planned.parts.length > 1 && zipChoice.value === "zip";
      const reply = await runTask<SplitReply>(pdfWorker(), "split",
        { file: chosen.file, parts: planned.parts, zip } satisfies SplitRequest, { signal: controller.signal, onProgress });
      if ("zip" in reply) {
        const name = `${baseName(chosen.file.name)}-split.zip`;
        row.row.dataset.state = "done";
        row.row.querySelector("p")!.replaceChildren(element("strong", name),
          ` · ${reply.files} PDFs · ${formatBytes(reply.zip.size)} · made in ${seconds(reply.milliseconds)} s`);
        row.progress.remove();
        row.row.append(row.link(name, reply.zip));
      } else if (reply.parts.length === 1) {
        row.done(reply.parts[0].name, reply.parts[0].blob, reply.parts[0].pages, reply.milliseconds);
      } else showParts(row, reply);
    }
  } catch (error) {
    if (!controller.signal.aborted) row.fail(error);
  } finally {
    if (active === controller) active = undefined;
    go.disabled = "problem" in plan();
  }
}

const pdf = singlePdf("/split-pdf", info, update);
options.addEventListener("input", update);
go.addEventListener("click", () => void split());
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) {
    reset();
    stopPdfWorker();
  }
});
update();
