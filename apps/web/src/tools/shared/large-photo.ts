import { readImageSize } from "../../lib/image-header";
import { maxPhotoPixels, workPixels } from "../compress-image/types";

/** Says so when a photo is so large that the tools work on a smaller copy of it. */
export async function noteLargePhoto(place: HTMLElement, files: File[], current: () => boolean) {
  for (const file of files) {
    const size = readImageSize(new Uint8Array(await file.slice(0, 1024 * 1024).arrayBuffer()));
    if (!current()) return;
    const pixels = size ? size.width * size.height : 0;
    if (pixels <= workPixels || pixels > maxPhotoPixels) continue;
    const note = document.createElement("p");
    note.className = "quiet";
    note.textContent = `This photo is very large (${Math.round(pixels / 1_000_000)} megapixels), so the finished one has at most 32.`;
    place.append(note);
    return;
  }
}
