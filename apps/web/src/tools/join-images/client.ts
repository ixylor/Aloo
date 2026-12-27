import { maxJoinPictures } from "../../lib/picture-cuts";
import type { CutResult, JoinRequest } from "../../workers/picture-cuts";
import { pictureResult, pictureWorker } from "../shared/picture-client";
import { sheetPhotos, type PhotoListItem } from "../shared/sheet-photos";

const settings = document.querySelector<HTMLFieldSetElement>("#join-settings")!;
const down = document.querySelector<HTMLInputElement>("#join-down")!;
const gap = document.querySelector<HTMLInputElement>("#join-gap")!;
const colour = document.querySelector<HTMLInputElement>("#join-colour")!;
const format = document.querySelector<HTMLSelectElement>("#join-format")!;
const result = pictureResult();
type JoinPhoto = PhotoListItem & { up: HTMLButtonElement; down: HTMLButtonElement };
const intake = sheetPhotos<JoinPhoto>({
  prefix: "join", route: "/join-images", limit: maxJoinPictures, copies: false,
  limitMessage: "Choose up to 20 pictures. Remove a picture to add another.",
  startWorker: pictureWorker.start, changed: refresh,
  makePhoto(item, row) {
    const photo = { ...item, up: row.querySelector<HTMLButtonElement>("[data-up]")!, down: row.querySelector<HTMLButtonElement>("[data-down]")! };
    photo.up.addEventListener("click", () => intake.move(photo, -1));
    photo.down.addEventListener("click", () => intake.move(photo, 1));
    return photo;
  },
  listChanged() {
    intake.photos.forEach((photo, index, photos) => {
      photo.up.disabled = index === 0;
      photo.down.disabled = index === photos.length - 1;
    });
  },
});

function refresh() {
  if (intake.loading || intake.photos.length < 2) {
    if (!intake.loading && intake.photos.length === 1) result.showError(new Error("Add one more picture to join them."));
    else result.clear();
    return;
  }
  if (!gap.validity.valid) {
    result.showError(new Error("Enter 0 to 200 for the gap."));
    return;
  }
  const extension = format.value;
  const request: JoinRequest = {
    photos: intake.photos.map(({ file, size }) => ({ file, ...size })),
    direction: down.checked ? "down" : "across",
    gap: gap.valueAsNumber,
    colour: colour.value,
    type: extension === "jpg" ? "image/jpeg" : "image/png",
  };
  result.schedule<CutResult>("join", request, ({ blob, preview, width, height, smaller }) => {
    const note = smaller ? " The joined picture was made smaller to fit." : "";
    result.show(`${width} × ${height} px.${note}`, preview, result.link(blob, `joined.${extension}`));
  });
}

settings.addEventListener("input", refresh);
window.addEventListener("pagehide", (event) => {
  if (event.persisted) return;
  result.clear();
  intake.stop();
  pictureWorker.stop();
});
