import { formatBytes } from "../../lib/format";
import { maxFileBytes, textTool, workerLimit } from "../shared/text-tool";
import { compute, fileToBase64 } from "./compute";

const buttons = [...document.querySelectorAll<HTMLButtonElement>("#base64-direction button")];
const picker = document.querySelector<HTMLInputElement>("#base64-file")!;
const dataUrl = document.querySelector<HTMLInputElement>("#base64-data-url")!;
let decode = false;
let lastFile: File | undefined;

const tool = textTool({
  compute,
  settings: () => ({ decode }),
  worker: () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
  fileName: "base64",
  render: (text: string) => text,
  reset() { lastFile = undefined; },
});

for (const button of buttons) {
  button.addEventListener("click", () => {
    decode = button.dataset.decode === "true";
    for (const other of buttons) other.setAttribute("aria-pressed", String(other === button));
    void tool.update();
  });
}

async function encodeFile(file: File) {
  if (file.size > maxFileBytes) {
    tool.note.textContent = `${file.name} is bigger than 25 MB. Choose a smaller file.`;
    return;
  }
  for (const input of tool.inputs) input.value = "";
  await tool.update();
  lastFile = file;
  tool.note.textContent = `Turning ${file.name} into Base64…`;
  try {
    const text = file.size * 4 / 3 > workerLimit
      ? await tool.inWorker<string>("file", { file, dataUrl: dataUrl.checked })
      : fileToBase64(new Uint8Array(await file.arrayBuffer()), file.type, dataUrl.checked);
    if (lastFile !== file) return;
    tool.setResult(text);
    tool.note.textContent = `${file.name} (${formatBytes(file.size)}) as Base64: ${formatBytes(text.length)}.`;
  } catch (failure) {
    if (lastFile === file) tool.note.textContent = failure instanceof Error ? failure.message : "Could not read this file.";
  }
}

picker.addEventListener("change", () => {
  if (picker.files?.[0]) void encodeFile(picker.files[0]);
  picker.value = "";
});
dataUrl.addEventListener("change", () => {
  if (lastFile && !tool.inputs[0].value) void encodeFile(lastFile);
});
