import { runTask } from "../../../../../packages/worker-runtime/src/index";
import type { PersonMask } from "../../workers/photo-cutout";
import type { BlurRequest, PictureOutput } from "../../workers/photo-fun";
import { imageStem } from "../shared/image-downloads";
import { photoPersonFinder } from "../shared/photo-person-finder";
import { photoFunWorker, pictureResult, singlePicture } from "../shared/picture-client";

const softness = document.querySelector<HTMLInputElement>("#blur-softness")!;
const finder = photoPersonFinder(photoFunWorker.start);
const result = pictureResult(undefined, photoFunWorker);
let file: File | undefined;
let person: PersonMask | undefined;
let finding: AbortController | undefined;

function refresh() {
  if (!file || !person) return;
  const request: BlurRequest = { file, person, softness: softness.valueAsNumber };
  result.schedule<PictureOutput>("blur", request, ({ blob, preview, width, height }) => {
    result.show(`${width} × ${height} px`, preview, result.link(blob, `${imageStem(request.file)}-blurred.jpg`));
  });
}

finder.button.addEventListener("click", async () => {
  if (!file || finding) return;
  finding = new AbortController();
  const { signal } = finding;
  finder.working("Finding the person…");
  try {
    const found = await runTask<PersonMask>(photoFunWorker.start(), "findPerson", file, { signal, onProgress: finder.update });
    if (signal.aborted) return;
    person = found;
    finder.hide();
    refresh();
  } catch (error) {
    if (signal.aborted) return;
    finder.show(error instanceof Error ? error.message : "Could not find a person in this photo.", true, false);
  } finally {
    if (!signal.aborted) finding = undefined;
  }
});

softness.addEventListener("input", refresh);
singlePicture("/blur-background", (photo) => {
  finding?.abort();
  finding = undefined;
  result.clear();
  person = undefined;
  file = photo;
  finder.show("", true, false);
});
window.addEventListener("pagehide", (event) => {
  if (event.persisted) return;
  finding?.abort();
  result.clear();
  photoFunWorker.stop();
});
