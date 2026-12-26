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
}

interface Candidate {
  blob: Blob;
  scale: number;
  quality: number;
}

export async function compressToTarget(
  encode: (quality: number, scale: number) => Promise<Blob>,
  { targetBytes, minBytes = 0, allowDownscale = true }: TargetOptions,
) {
  if (!Number.isFinite(targetBytes) || targetBytes < 0 || !Number.isFinite(minBytes) ||
      minBytes < 0 || minBytes > targetBytes) {
    throw new RangeError("Choose a valid file size range.");
  }
  const lowestQuality = 0.05;
  const fits = ({ blob }: Candidate) => blob.size >= minBytes && blob.size <= targetBytes;
  let closest: Candidate | undefined;

  function distance({ blob }: Candidate) {
    return Math.max(0, minBytes - blob.size, blob.size - targetBytes);
  }

  async function sample(quality: number, scale: number): Promise<Candidate> {
    const candidate = { blob: await encode(quality, scale), quality, scale };
    if (!closest || distance(candidate) < distance(closest) ||
        (distance(candidate) === distance(closest) &&
          (scale > closest.scale || (scale === closest.scale && quality > closest.quality)))) {
      closest = candidate;
    }
    return candidate;
  }

  let scale = 1;
  for (let pass = 0; pass < 7; pass++) {
    const high = await sample(1, scale);
    if (fits(high)) return { ...high, hitTarget: true };
    if (high.blob.size < minBytes) break;

    const low = await sample(lowestQuality, scale);
    if (low.blob.size <= targetBytes) {
      let lower = lowestQuality;
      let upper = 1;
      for (let step = 0; step < 9; step++) {
        const quality = (lower + upper) / 2;
        const trial = await sample(quality, scale);
        if (trial.blob.size <= targetBytes) lower = quality;
        else upper = quality;
      }
      break;
    }
    if (!allowDownscale) break;
    const nextScale = Math.max(1 / 1024, scale * Math.min(0.85, Math.sqrt(targetBytes / low.blob.size)));
    if (nextScale >= scale) break;
    scale = nextScale;
  }

  const result = closest!;
  return { ...result, hitTarget: fits(result) };
}
