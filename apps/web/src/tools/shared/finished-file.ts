import styles from "./finished-file.css?inline";
import icons from "../../components/tool-icons.svg?url";
import { formatBytes } from "../../lib/format";
import { privateFileRoute, saveFile } from "../../lib/saved-data";
import { drawPicture, route } from "./file-steps";

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", className = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

// Only pages with a result need these styles, so they come along with this code.
const sheet = new CSSStyleSheet();
sheet.replaceSync(styles);
document.adoptedStyleSheets.push(sheet);

type Choice = [route: string, name: string, kind: string];

export function bringFile(link: HTMLAnchorElement, readFile: () => File, note: HTMLElement) {
  if (privateFileRoute(link.pathname)) return;
  link.addEventListener("click", async (event) => {
    event.preventDefault();
    try {
      const from = document.querySelector(".title h1")?.textContent ?? "";
      await saveFile(link.pathname, readFile(), from);
      location.assign(link.href);
    } catch {
      note.textContent = "Could not bring the file along. Download it, then add it to the next tool.";
    }
  });
}

export function showFinishedFile(work: HTMLElement, link: HTMLAnchorElement, blob: Blob, original: File | undefined,
  files: HTMLElement, preview: HTMLElement, next: HTMLElement) {
  const result = link.closest<HTMLElement>(".result") ?? link.parentElement!;
  // Say each thing once: many tools already name the file or give both sizes.
  const said = result.textContent ?? "";
  const size = element("p", formatBytes(blob.size), "result-size");
  const was = element("p", original ? `It was ${formatBytes(original.size)}` : "");
  const name = element("strong", link.download);
  was.hidden = !original || said.includes("→");
  name.hidden = said.includes(link.download);
  result.prepend(name, size, was);
  // These lines push the button down, so keep it in view for someone who just pressed the action.
  if (document.activeElement === link) result.scrollIntoView({ block: "nearest" });
  let resize: HTMLAnchorElement | undefined;
  let resizeStatus: HTMLElement | undefined;
  if (result.dataset.state === "missed" && route !== "/resize-image" && original?.type.startsWith("image/")) {
    resize = element("a", "Resize it first", "btn");
    resize.href = "/resize-image";
    resizeStatus = element("p");
    resizeStatus.setAttribute("role", "status");
    bringFile(resize, () => original, resizeStatus);
    link.before(resize, resizeStatus);
  }
  const image = blob.type.startsWith("image/") && blob.type !== "image/x-icon" && blob.type !== "image/vnd.microsoft.icon";
  let active = true;
  let shown: HTMLCanvasElement | undefined;

  const finishedPicture = () => {
    const canvas = element("canvas");
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", "Finished picture");
    return canvas;
  };

  // A page with its own editor shows the original there, so its result shows only the finished picture.
  const own = result.querySelector("img[src], canvas");
  if (image && !work.dataset.editor && !own) {
    const after = finishedPicture();
    const before = element("canvas");
    void Promise.all([
      drawPicture(after, blob), original?.type.startsWith("image/") ? drawPicture(before, original).catch(() => undefined) : undefined,
    ]).then(([now, was]) => {
      if (!active) return;
      preview.hidden = false;
      if (!was || Math.abs(now.width / now.height - was.width / was.height) > .005) {
        preview.append(after);
        files.hidden = true;
        return;
      }
      const compare = element("div", "", "compare");
      compare.style.aspectRatio = `${now.width} / ${now.height}`;
      compare.style.maxWidth = `${450 * now.width / now.height}px`;
      const line = element("span", "", "line");
      const slider = element("input");
      slider.type = "range";
      slider.value = "50";
      slider.setAttribute("aria-label", "Compare before and after");
      before.className = "before";
      before.setAttribute("aria-hidden", "true");
      function slide() {
        before.style.clipPath = `inset(0 ${100 - slider.valueAsNumber}% 0 0)`;
        line.style.left = `${slider.value}%`;
      }
      slider.addEventListener("input", slide);
      slide();
      compare.append(after, before, line, element("b", "Before"), element("b", "After", "end"), slider);
      preview.append(compare);
      files.hidden = true;
    }).catch(() => {});
  } else if (image && !own) {
    const after = shown = finishedPicture();
    after.className = "result-picture";
    after.hidden = true;
    link.before(after);
    void drawPicture(after, blob).then(() => { after.hidden = false; }).catch(() => {});
  }

  const configured = JSON.parse(work.dataset.next ?? "[]") as Choice[];
  const pdfChoices: Choice[] = [["/compress-pdf", "Compress PDF", "pdf"], ["/merge-pdf", "Merge PDFs", "pdf"], ["/split-pdf", "Split PDF", "pdf"]];
  const imageChoices: Choice[] = [["/compress-image", "Compress image", "images"], ["/resize-image", "Resize image", "images"], ["/images-to-pdf", "Images to PDF", "pdf"]];
  const fileChoices: Choice[] = [["/zip-files", "Zip files", "files"], ["/split-file", "Split file", "files"], ["/checksum", "File checksum", "files"]];
  const kind = (file: Blob, name: string) => file.type.startsWith("image/") ? "image"
    : file.type === "application/pdf" || /\.pdf$/i.test(name) ? "pdf" : "file";
  const outputKind = kind(blob, link.download);
  const routes = (picked: File) => {
    const pickedKind = kind(picked, picked.name);
    const generic = pickedKind === "pdf" ? pdfChoices : pickedKind === "image" ? imageChoices : fileChoices;
    const choices = pickedKind !== outputKind || outputKind === "file" ? generic : configured;
    return choices.filter(([path]) => path !== route);
  };
  if (configured.length) {
    const finished = new File([blob], link.download, { type: blob.type });
    let chosen = finished;
    const list = element("div");
    const note = element("p");
    note.setAttribute("role", "status");
    next.append(element("h2", "What next?"));
    next.append(list);
    function describe() {
      list.replaceChildren();
      for (const [path, title, cat] of routes(chosen)) {
        const go = element("a", title);
        const detail = element("small");
        go.href = path;
        const icon = element("span", "", "ico");
        icon.dataset.cat = cat;
        icon.innerHTML = '<svg class="i" aria-hidden="true"><use></use></svg>';
        icon.querySelector("use")!.setAttribute("href", icons + "#" + path.slice(1));
        go.prepend(icon);
        go.append(detail);
        bringFile(go, () => chosen, note);
        detail.textContent = privateFileRoute(path)
          ? "Opens without the file. It is never stored." : `Takes ${chosen.name}, ${formatBytes(chosen.size)}`;
        list.append(go);
      }
    }
    if (original) {
      const swap = element("button", "Take the original instead", "text");
      swap.type = "button";
      swap.addEventListener("click", () => {
        chosen = chosen === original ? finished : original;
        swap.textContent = chosen === original ? "Take the finished file instead" : "Take the original instead";
        describe();
      });
      next.append(swap);
    }
    next.append(note);
    describe();
    next.hidden = false;
  }
  return () => {
    active = false;
    name.remove();
    size.remove();
    was.remove();
    shown?.remove();
    resize?.remove();
    resizeStatus?.remove();
  };
}
