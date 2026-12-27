export interface Adjustments {
  brightness: number;
  contrast: number;
  saturation: number;
  blur: number;
  sharpen: number;
  blackAndWhite: boolean;
}

export const neutral: Readonly<Adjustments> = {
  brightness: 0, contrast: 0, saturation: 0, blur: 0, sharpen: 0, blackAndWhite: false,
};

export function isNeutral({ brightness, contrast, saturation, blur, sharpen, blackAndWhite }: Adjustments) {
  return !(brightness || contrast || saturation || blur || sharpen || blackAndWhite);
}

type Pixels = Uint8ClampedArray<ArrayBuffer>;

// A moving sum for each line, extending the edge colours past the image bounds.
// Keep alpha in the sum and divide by it to recover the unassociated colour.
function box(input: Uint8ClampedArray, output: Pixels, lines: number, length: number,
  lineStride: number, pixelStride: number, radius: number) {
  if (length === 1) {
    output.set(input);
    return;
  }
  radius = Math.min(radius, length - 1);
  const whole = Math.floor(radius);
  const fraction = radius - whole;
  const weight = 2 * radius + 1;
  for (let line = 0; line < lines; line++) {
    const start = line * lineStride;
    const firstAlpha = input[start + 3] * (whole + 1);
    let alpha = firstAlpha;
    let red = input[start] * firstAlpha;
    let green = input[start + 1] * firstAlpha;
    let blue = input[start + 2] * firstAlpha;
    for (let x = 1; x <= whole; x++) {
      const index = start + x * pixelStride;
      const a = input[index + 3];
      alpha += a;
      red += input[index] * a;
      green += input[index + 1] * a;
      blue += input[index + 2] * a;
    }
    for (let x = 0, index = start; x < length; x++, index += pixelStride) {
      const outerLeft = start + Math.max(0, x - whole - 1) * pixelStride;
      const outerRight = start + Math.min(length - 1, x + whole + 1) * pixelStride;
      const leftAlpha = input[outerLeft + 3] * fraction;
      const rightAlpha = input[outerRight + 3] * fraction;
      const total = alpha + leftAlpha + rightAlpha;
      output[index] = total ? (red + input[outerLeft] * leftAlpha + input[outerRight] * rightAlpha) / total : 0;
      output[index + 1] = total ? (green + input[outerLeft + 1] * leftAlpha + input[outerRight + 1] * rightAlpha) / total : 0;
      output[index + 2] = total ? (blue + input[outerLeft + 2] * leftAlpha + input[outerRight + 2] * rightAlpha) / total : 0;
      output[index + 3] = total / weight;

      const left = start + Math.max(0, x - whole) * pixelStride;
      const gone = input[left + 3];
      const added = input[outerRight + 3];
      alpha += added - gone;
      red += input[outerRight] * added - input[left] * gone;
      green += input[outerRight + 1] * added - input[left + 1] * gone;
      blue += input[outerRight + 2] * added - input[left + 2] * gone;
    }
  }
}

function blurPass(input: Uint8ClampedArray, scratch: Pixels, output: Pixels,
  width: number, height: number, radius: number) {
  box(input, scratch, height, width, width * 4, 4, radius);
  box(scratch, output, width, height, 4, width * 4, radius);
}

// Set up the adjustment using the whole photo's dimensions, even when apply
// receives just a strip. The overlap covers every blur and sharpen sample.
export function createAdjustment(width: number, height: number, settings: Adjustments, scale = 1) {
  const { brightness, contrast, saturation, blackAndWhite } = settings;
  const photoRadius = Math.min(128, Math.max(2, Math.max(width, height) * .045));
  const blur = photoRadius * settings.blur / 100 * scale;
  const sharpen = settings.sharpen / 100 * 2;
  const sharpenRadius = sharpen ? 2 * scale : 0;
  const colour = blackAndWhite ? 0 : 1 + saturation / 100;
  const tone = new Uint8ClampedArray(256);
  const light = brightness / 100;
  const slope = contrast <= 0 ? 1 + contrast / 100 : 1 + contrast / 50;
  for (let i = 0; i < tone.length; i++) {
    const lit = light < 0 ? i * (1 + light) : i + (255 - i) * light;
    tone[i] = (lit - 127.5) * slope + 127.5;
  }
  return {
    overlap: 2 * Math.ceil(blur) + Math.ceil(sharpenRadius),
    apply(data: Uint8ClampedArray, w: number, h: number): Pixels {
      const result = blur ? new Uint8ClampedArray(data.length) : new Uint8ClampedArray(data);
      const scratch = blur || sharpen ? new Uint8ClampedArray(data.length) : undefined;
      if (blur && scratch) {
        blurPass(data, scratch, result, w, h, blur);
        blurPass(result, scratch, result, w, h, blur);
      }
      if (brightness || contrast || colour !== 1) {
        for (let i = 0; i < result.length; i += 4) {
          const r = tone[result[i]], g = tone[result[i + 1]], b = tone[result[i + 2]];
          const grey = .2126 * r + .7152 * g + .0722 * b;
          result[i] = grey + (r - grey) * colour;
          result[i + 1] = grey + (g - grey) * colour;
          result[i + 2] = grey + (b - grey) * colour;
        }
      }
      if (sharpen && scratch) {
        const soft = new Uint8ClampedArray(data.length);
        blurPass(result, scratch, soft, w, h, sharpenRadius);
        for (let i = 0; i < result.length; i += 4) {
          if (!result[i + 3] || !soft[i + 3]) continue;
          for (let channel = i; channel < i + 3; channel++) {
            result[channel] += (result[channel] - soft[channel]) * sharpen;
          }
        }
      }
      return result;
    },
  };
}

export function adjustPixels(data: Uint8ClampedArray, width: number, height: number, settings: Adjustments, scale = 1) {
  return createAdjustment(width, height, settings, scale).apply(data, width, height);
}
