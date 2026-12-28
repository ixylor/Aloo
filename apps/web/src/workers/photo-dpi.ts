import { serveTasks } from "../../../../packages/worker-runtime/src/index";
import { readDpi, writeDpi } from "../lib/image-dpi";
import { readImageSize } from "../lib/image-header";
import { maxBytes } from "../tools/compress-image/types";

export interface PhotoDpiInfo {
  width: number;
  height: number;
  type: "jpeg" | "png";
  dpi: ReturnType<typeof readDpi>;
}

serveTasks<{ inspect: File; save: { file: File; dpi: number; type: PhotoDpiInfo["type"] } }>(self, {
  async inspect(file, { signal }): Promise<PhotoDpiInfo> {
    if (file.size > maxBytes) throw new Error("Choose an image of 50 MB or less.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    signal.throwIfAborted();
    const size = readImageSize(bytes);
    if (size?.type !== "jpeg" && size?.type !== "png") throw new Error("Choose a JPG or PNG image.");
    return { ...size, type: size.type, dpi: readDpi(bytes) };
  },
  async save({ file, dpi, type }, { signal }) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    signal.throwIfAborted();
    return new Blob([writeDpi(bytes, dpi)], { type: `image/${type}` });
  },
});
