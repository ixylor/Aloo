import { serveTasks } from "../../../../packages/worker-runtime/src/index";
import { formByteRange } from "../lib/form-presets";
import { readImageSize } from "../lib/image-header";
import { padJpegToMinBytes } from "../lib/jpeg-pad";
import { maxBytes, maxPhotoPixels } from "../tools/compress-image/types";
import { openEditableImage, saveImage } from "./image";

export interface BiggerPhoto {
  blob?: Blob;
  converted?: boolean;
}

serveTasks<{ enlarge: { file: File; kb: number } }>(self, {
  async enlarge({ file, kb }, { signal }): Promise<BiggerPhoto> {
    if (file.size > maxBytes) throw new Error("Choose an image of 50 MB or less.");
    const { minBytes } = formByteRange(kb, kb);
    const bytes = new Uint8Array(await file.arrayBuffer());
    signal.throwIfAborted();
    const header = readImageSize(bytes);
    if (!header || !["jpeg", "png", "webp"].includes(header.type)) {
      throw new Error("Choose a JPG, PNG or WebP image.");
    }
    if (header.width * header.height > maxPhotoPixels) throw new Error("Choose a photo up to 64 megapixels.");
    if (bytes.length >= minBytes) return {};
    if (header.type === "jpeg") {
      return { blob: new Blob([padJpegToMinBytes(bytes, minBytes)], { type: "image/jpeg" }) };
    }

    const { bitmap } = await openEditableImage(file, signal);
    try {
      const jpg = await saveImage(bitmap, "image/jpeg", bitmap.width, bitmap.height);
      signal.throwIfAborted();
      if (jpg.size >= minBytes) return { blob: jpg, converted: true };
      const padded = padJpegToMinBytes(new Uint8Array(await jpg.arrayBuffer()), minBytes);
      return { blob: new Blob([padded], { type: "image/jpeg" }), converted: true };
    } finally {
      bitmap.close();
    }
  },
});
