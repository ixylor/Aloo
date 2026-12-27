import type { TaskContext } from "../../../../packages/worker-runtime/src/index";
import { padJpegToMinBytes, setJpegDpi } from "../lib/jpeg-pad";
import { sheetDpi } from "../lib/print-sheet";
import { compressToTarget } from "../lib/target-size";
import { encodeCanvas } from "./image";

export async function encodeFormJpeg(canvas: OffscreenCanvas, { minBytes, targetBytes, dpi = sheetDpi }: {
  minBytes: number;
  targetBytes: number;
  dpi?: number;
}, { signal, progress }: Pick<TaskContext, "signal" | "progress">) {
  let attempts = 0;
  let paddable: { blob: Blob; quality: number } | undefined;
  const result = await compressToTarget(async (quality) => {
    signal.throwIfAborted();
    const encoded = await encodeCanvas(canvas, "image/jpeg", quality);
    const bytes = setJpegDpi(new Uint8Array(await encoded.arrayBuffer()), dpi);
    const blob = new Blob([bytes], { type: "image/jpeg" });
    // A JPEG comment needs four bytes, even when the shortfall is smaller.
    if (blob.size < minBytes && Math.max(minBytes, blob.size + 4) <= targetBytes &&
        (!paddable || quality > paddable.quality)) {
      paddable = { blob, quality };
    }
    progress(Math.min(95, ++attempts * 8));
    return blob;
  }, { minBytes, targetBytes, allowDownscale: false });

  signal.throwIfAborted();
  if (result.hitTarget) return { blob: result.blob, hitTarget: true, padded: false };
  if (!paddable) return { blob: result.blob, hitTarget: false, padded: false };
  const bytes = padJpegToMinBytes(new Uint8Array(await paddable.blob.arrayBuffer()), minBytes);
  return { blob: new Blob([bytes], { type: "image/jpeg" }), hitTarget: true, padded: true };
}
