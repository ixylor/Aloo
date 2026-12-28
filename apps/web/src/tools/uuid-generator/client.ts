import { makeUuids } from "../../lib/everyday";

const $ = <T extends Element>(selector: string) => document.querySelector<T>(selector)!;
const count = $<HTMLInputElement>("#uuid-count");
const upper = $<HTMLInputElement>("#uuid-upper");
const plain = $<HTMLInputElement>("#uuid-plain");
const list = $<HTMLElement>("#uuids");
const status = $<HTMLElement>("#uuid-status");
const copy = $<HTMLButtonElement>("#uuid-copy");
const download = $<HTMLAnchorElement>("#uuid-download");
let ids: string[] = [];
let url = "";

const style = (id: string) => {
  const text = plain.checked ? id.replaceAll("-", "") : id;
  return upper.checked ? text.toUpperCase() : text;
};

function render() {
  const text = ids.map(style).join("\n");
  list.textContent = text;
  if (url) URL.revokeObjectURL(url);
  url = URL.createObjectURL(new Blob([text + "\n"], { type: "text/plain" }));
  download.href = url;
  download.download = ids.length === 1 ? "uuid.txt" : "uuids.txt";
}

function makeNew() {
  const wanted = Math.round(count.valueAsNumber);
  const n = Number.isFinite(wanted) ? Math.min(1000, Math.max(1, wanted)) : 1;
  status.textContent = Number.isFinite(wanted) && wanted !== n ? `Made ${n.toLocaleString()} (the most is 1,000, the least is 1).` : "";
  ids = makeUuids(n);
  render();
}

$("#uuid-new").addEventListener("click", makeNew);
count.addEventListener("input", () => { if (count.value) makeNew(); });
count.addEventListener("change", makeNew);
upper.addEventListener("change", render);
plain.addEventListener("change", render);
$("#uuid-form").addEventListener("submit", (event) => { event.preventDefault(); makeNew(); });
copy.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(list.textContent ?? "");
    copy.textContent = "Copied";
  } catch {
    getSelection()?.selectAllChildren(list);
    copy.textContent = "Press Ctrl+C to copy";
  }
  setTimeout(() => { copy.textContent = "Copy"; }, 2000);
});

makeNew();
