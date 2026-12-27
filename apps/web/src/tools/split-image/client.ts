import type { SplitRequest, SplitResult } from "../../workers/picture-cuts";
import { editedImageName, imageDownloads, imageStem } from "../shared/image-downloads";
import { pictureResult, pictureWorker, singlePicture } from "../shared/picture-client";

const settings = document.querySelector<HTMLFieldSetElement>("#split-settings")!;
const across = document.querySelector<HTMLInputElement>("#split-across")!;
const down = document.querySelector<HTMLInputElement>("#split-down")!;
const square = document.querySelector<HTMLInputElement>("#split-square")!;
const order = document.querySelector<HTMLElement>("#split-order")!;
let file: File | undefined;
const result = pictureResult(() => {
  zip.reset();
  order.hidden = true;
});
const zip = imageDownloads(pictureWorker, result.status, () => result.signal, () => `${imageStem(file!)}-parts.zip`);

function refresh() {
  if (!file) return;
  if (!across.validity.valid || !down.validity.valid) {
    result.showError(new Error("Enter 1 to 10 for Across and Down."));
    return;
  }
  const original = file;
  const request: SplitRequest = { file: original, columns: across.valueAsNumber, rows: down.valueAsNumber, square: square.checked };
  result.schedule<SplitResult>("split", request, ({ parts, preview, width, height, extension }) => {
    const links = parts.map((part, index) => {
      const number = index + 1;
      const link = zip.add(part, editedImageName(original, `part-${number}`, extension));
      link.textContent = `Download part ${number}`;
      return link;
    });
    order.textContent = `Post part ${parts.length} first and part 1 last if the newest post shows first.`;
    order.hidden = false;
    zip.finish();
    result.show(`${parts.length} parts, ${width} × ${height} px each`, preview, ...links);
  });
}

settings.addEventListener("input", refresh);
for (const preset of settings.querySelectorAll<HTMLButtonElement>("[data-grid]")) {
  preset.addEventListener("click", () => {
    const [columns, rows] = preset.dataset.grid!.split(" ");
    across.value = columns;
    down.value = rows;
    refresh();
  });
}
singlePicture("/split-image", (original) => {
  file = original;
  refresh();
});
window.addEventListener("pagehide", (event) => {
  if (event.persisted) return;
  result.clear();
  pictureWorker.stop();
});
