export function fitDimensions(
  width: number, height: number, { maxWidth, maxHeight }: { maxWidth: number; maxHeight: number },
) {
  if (![width, height, maxWidth, maxHeight].every((value) => Number.isFinite(value) && value >= 1)) {
    throw new RangeError("Image dimensions must be at least one pixel.");
  }
  const scale = Math.min(1, maxWidth / width, maxHeight / height);
  return {
    width: Math.max(1, Math.min(Math.round(width * scale), Math.floor(maxWidth))),
    height: Math.max(1, Math.min(Math.round(height * scale), Math.floor(maxHeight))),
  };
}

export interface TargetOptions {
  targetBytes: number;
  minBytes?: number;
  allowDownscale?: boolean;
  originalBytes?: Blob | number;
  minScale?: number;
  dimensions?: (scale: number) => { width: number; height: number };
}

interface Candidate {
  blob: Blob;
  scale: number;
  quality: number;
}

export async function compressToTarget(
  encode: (quality: number, scale: number) => Promise<Blob>,
  {
    targetBytes, minBytes = 0, allowDownscale = true, originalBytes,
    minScale = 1 / 1024, dimensions,
  }: TargetOptions,
) {
  if (!Number.isFinite(targetBytes) || targetBytes < 0 || !Number.isFinite(minBytes) ||
      minBytes < 0 || minBytes > targetBytes) {
    throw new RangeError("Choose a valid file size range.");
  }
  if (!Number.isFinite(minScale) || minScale <= 0 || minScale > 1) {
    throw new RangeError("Choose a valid minimum image scale.");
  }
  const original = typeof originalBytes === "number" ? undefined : originalBytes;
  const originalSize = original?.size ?? (typeof originalBytes === "number" ? originalBytes : Infinity);
  const ceiling = Math.min(targetBytes, original ? originalSize - 1 : originalSize);
  const lowestQuality = 0.05;
  const fits = ({ blob }: Candidate) => blob.size >= minBytes && blob.size <= ceiling;
  let closest: Candidate | undefined;

  function distance({ blob }: Candidate) {
    return Math.max(0, minBytes - blob.size, blob.size - ceiling);
  }

  async function sample(quality: number, scale: number): Promise<Candidate> {
    const candidate = { blob: await encode(quality, scale), quality, scale };
    if (blobCanReplaceOriginal(candidate.blob) && (!closest || distance(candidate) < distance(closest) ||
        (distance(candidate) === distance(closest) &&
          (scale > closest.scale || (scale === closest.scale && quality > closest.quality))))) {
      closest = candidate;
    }
    return candidate;
  }

  function blobCanReplaceOriginal(blob: Blob) {
    return original ? blob.size < originalSize : blob.size <= originalSize;
  }

  let scale = 1;
  for (let pass = 0; pass < 7; pass++) {
    const high = await sample(1, scale);
    if (fits(high)) return { ...high, hitTarget: true, keptOriginal: false };
    if (high.blob.size < minBytes || high.blob.size === 0) break;

    const low = await sample(lowestQuality, scale);
    if (low.blob.size <= ceiling) {
      let lower = lowestQuality;
      let upper = 1;
      for (let step = 0; step < 9; step++) {
        const quality = (lower + upper) / 2;
        const trial = await sample(quality, scale);
        if (trial.blob.size <= ceiling) lower = quality;
        else upper = quality;
      }
      break;
    }
    if (!allowDownscale) break;
    const nextScale = Math.max(minScale, scale * Math.min(0.85, Math.sqrt(Math.max(0, ceiling) / low.blob.size)));
    if (nextScale >= scale) break;
    if (dimensions) {
      const current = dimensions(scale);
      const next = dimensions(nextScale);
      if (current.width === next.width && current.height === next.height) break;
    }
    scale = nextScale;
  }

  if (closest) return { ...closest, hitTarget: fits(closest), keptOriginal: false };
  if (original) {
    return {
      blob: original, scale: 1, quality: 1, keptOriginal: true,
      hitTarget: original.size >= minBytes && original.size <= targetBytes,
    };
  }
  throw new Error("Could not make the image smaller.");
}
