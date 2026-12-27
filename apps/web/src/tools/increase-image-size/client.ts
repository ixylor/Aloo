import type { BiggerPhoto } from "../../workers/increase-image-size";
import { imageStem } from "../shared/image-downloads";
import { pictureResult, singlePicture } from "../shared/picture-client";
import { photoWorker } from "../shared/photo-worker";

const worker = photoWorker(() => new Worker(new URL("../../workers/increase-image-size.ts", import.meta.url), { type: "module" }));
const result = pictureResult(undefined, worker);
const settings = document.querySelector<HTMLFieldSetElement>("#bigger-settings")!;
const input = settings.querySelector("input")!;
let file: File | undefined;

function render() {
  const kb = input.valueAsNumber;
  if (!input.validity.valid) {
    result.showError(new Error("Enter a whole number from 1 to 25,000."));
    return;
  }
  if (!file) return;
  const name = `${imageStem(file)}-${kb}kb.jpg`;
  result.schedule<BiggerPhoto>("enlarge", { file, kb }, ({ blob, converted }) => {
    if (!blob) {
      result.show(`This file is already at least ${kb} KB.`, undefined);
      return;
    }
    const size = Math.floor(blob.size / 1024);
    const note = converted ? " Saved as a high-quality JPG with a white background where it was see-through." : "";
    result.show(`Ready to save (${size} KB).${note}`, undefined, result.link(blob, name));
  });
}

singlePicture("/increase-image-size", (picked) => {
  file = picked;
  render();
});
input.addEventListener("input", render);
for (const button of settings.querySelectorAll("button")) {
  button.addEventListener("click", () => {
    input.value = button.value;
    render();
  });
}
