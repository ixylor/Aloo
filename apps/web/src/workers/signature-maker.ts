import { serveTasks, type TaskContext } from "../../../../packages/worker-runtime/src/index";
import { formByteRange } from "../lib/form-presets";
import { signaturePresets } from "../tools/signature-cleaner/settings";
import { drawStrokes, inkBounds, type Stroke } from "../tools/signature-maker/strokes";
import { encodeFormJpeg } from "./form-jpeg";
import { encodeCanvas } from "./image";

interface SignatureRequest { strokes: Stroke[]; jpg: boolean; presetId: string }

async function save({ strokes, jpg, presetId }: SignatureRequest, task: TaskContext) {
  const { left, top, width, height } = inkBounds(strokes);
  const preset = signaturePresets.find(({ id }) => id === presetId);
  const margin = preset ? Math.max(2, Math.round(Math.min(preset.widthPx, preset.heightPx) * 0.06)) : 4;
  const canvas = new OffscreenCanvas(preset?.widthPx ?? Math.ceil(width * 2) + margin * 2,
    preset?.heightPx ?? Math.ceil(height * 2) + margin * 2);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser could not prepare the signature.");
  try {
    if (jpg) {
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    const scale = preset
      ? Math.min((canvas.width - margin * 2) / width, (canvas.height - margin * 2) / height)
      : 2;
    context.translate((canvas.width - width * scale) / 2, (canvas.height - height * scale) / 2);
    context.scale(scale, scale);
    context.translate(-left, -top);
    drawStrokes(context, strokes);
    if (preset) {
      const { minBytes, maxBytes } = formByteRange(preset.minKB, preset.maxKB);
      const { blob, hitTarget } = await encodeFormJpeg(canvas, { minBytes, targetBytes: maxBytes }, task);
      if (!hitTarget) throw new Error("The signature could not fit this form’s file size range.");
      return blob;
    }
    return await encodeCanvas(canvas, jpg ? "image/jpeg" : "image/png", 0.95);
  } finally {
    canvas.width = canvas.height = 1;
  }
}

serveTasks<{ save: SignatureRequest }>(self, { save });
