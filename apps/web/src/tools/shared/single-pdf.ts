/** One PDF chosen by the drop area: shows its name, size and page count, or why it can't be used. */
import { takeFile } from "../../lib/saved-data";
import { formatBytes } from "../../lib/format";
import { pageCount } from "../../lib/pdf-pages";
import { listenForImages } from "./image-client";
import { countPages, isPdf, messageOf } from "./pdf-client";

export interface ChosenPdf { file: File; pages: number }

export function singlePdf(route: string, info: HTMLElement, onChange: (chosen: ChosenPdf | undefined) => void) {
  let current: ChosenPdf | undefined;
  let attempt = 0;

  async function choose(file: File) {
    const run = ++attempt;
    current = undefined;
    onChange(undefined);
    info.hidden = false;
    info.removeAttribute("data-state");
    info.classList.remove("result");
    info.textContent = `${file.name} · ${formatBytes(file.size)} · counting pages…`;
    try {
      const pages = await countPages(file);
      if (run !== attempt) return;
      current = { file, pages };
      info.replaceChildren(Object.assign(document.createElement("strong"), { textContent: file.name }),
        ` · ${pageCount(pages)} · ${formatBytes(file.size)}`);
      onChange(current);
    } catch (error) {
      if (run !== attempt) return;
      info.classList.add("result");
      info.dataset.state = "error";
      info.textContent = `${file.name}: ${messageOf(error, "This PDF could not be read.")}`;
    }
  }

  listenForImages((files) => { if (files[0]) void choose(files[0]); }, isPdf);
  takeFile(route).then((handed) => {
    if (handed && !current && !attempt) void choose(handed);
  }).catch(() => {
    if (!attempt) info.textContent = "Could not check for a file from the homepage. You can add it here.";
  });
  return { get current() { return current; } };
}
