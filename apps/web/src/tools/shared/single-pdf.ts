/** One PDF chosen by the drop area: shows its name, size and page count, or why it can't be used. */
import { takeFile } from "../../lib/saved-data";
import { formatBytes } from "../../lib/format";
import { pageCount } from "../../lib/pdf-pages";
import { listenForImages } from "./image-client";
import { countPages, isPdf, messageOf } from "./pdf-client";

export interface ChosenPdf { file: File; pages: number }

const bold = (text: string) => Object.assign(document.createElement("strong"), { textContent: text });

/**
 * One PDF from the drop area or the homepage. `check` reads it in the worker (while `reading`
 * shows), `show` describes what it found; a failed check shows its message instead.
 */
export function onePdf<T>(route: string, info: HTMLElement, options: {
  reading: string;
  check: (file: File) => Promise<T>;
  show: (file: File, found: T) => (string | Node)[];
  onChange: (chosen: { file: File; found: T } | undefined) => void;
}) {
  let current: { file: File; found: T } | undefined;
  let attempt = 0;
  let help: HTMLElement | undefined;

  async function choose(file: File) {
    const run = ++attempt;
    help?.remove();
    current = undefined;
    options.onChange(undefined);
    info.hidden = false;
    info.removeAttribute("data-state");
    info.classList.remove("result");
    info.textContent = `${file.name} · ${formatBytes(file.size)} · ${options.reading}`;
    try {
      const found = await options.check(file);
      if (run !== attempt) return;
      current = { file, found };
      info.replaceChildren(...options.show(file, found));
      options.onChange(current);
    } catch (error) {
      if (run !== attempt) return;
      info.classList.add("result");
      info.dataset.state = "error";
      const message = messageOf(error, "This PDF could not be read.");
      info.textContent = `${file.name}: ${message}`;
      if (route !== "/unlock-pdf" && /Unlock it first/i.test(message)) {
        const { bringFile } = await import("./finished-file");
        if (run !== attempt) return;
        const link = document.createElement("a");
        link.className = "btn";
        link.href = "/unlock-pdf";
        link.textContent = "Unlock this PDF";
        const note = document.createElement("span");
        note.setAttribute("role", "status");
        bringFile(link, () => file, note);
        help = document.createElement("p");
        help.append(link, note);
        info.after(help);
      }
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

/** The name in bold, then any notes and the size. */
export const nameAndSize = (file: File, ...more: string[]) =>
  [bold(file.name), ` · ${[...more, formatBytes(file.size)].join(" · ")}`];

export function singlePdf(route: string, info: HTMLElement, onChange: (chosen: ChosenPdf | undefined) => void) {
  const chosen = onePdf(route, info, {
    reading: "counting pages…",
    check: (file) => countPages(file),
    show: (file, pages) => nameAndSize(file, pageCount(pages)),
    onChange: (picked) => onChange(picked && { file: picked.file, pages: picked.found }),
  });
  return { get current(): ChosenPdf | undefined {
    const picked = chosen.current;
    return picked && { file: picked.file, pages: picked.found };
  } };
}
