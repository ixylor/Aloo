interface RgbaImage {
  data: Uint8Array | Uint8ClampedArray;
  width: number;
  height: number;
}

function luma(data: RgbaImage["data"], offset: number) {
  return 0.299 * data[offset] + 0.587 * data[offset + 1] + 0.114 * data[offset + 2];
}

export function ssim(a: RgbaImage, b: RgbaImage): number {
  const { width, height } = a;
  if (width !== b.width || height !== b.height ||
      !Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 ||
      a.data.length !== width * height * 4 || b.data.length !== a.data.length) {
    throw new RangeError("Both images must have the same dimensions and complete RGBA data.");
  }

  const windowWidth = Math.min(8, width);
  const windowHeight = Math.min(8, height);
  const samples = windowWidth * windowHeight;
  const c1 = (0.01 * 255) ** 2;
  const c2 = (0.03 * 255) ** 2;
  const lastX = width - windowWidth;
  const lastY = height - windowHeight;
  let total = 0;
  let windows = 0;
  for (let top = 0; ; top = Math.min(top + 4, lastY)) {
    for (let left = 0; ; left = Math.min(left + 4, lastX)) {
      let sumA = 0, sumB = 0, squareA = 0, squareB = 0, product = 0;
      for (let y = top; y < top + windowHeight; y++) {
        let offset = (y * width + left) * 4;
        for (let x = 0; x < windowWidth; x++, offset += 4) {
          const av = luma(a.data, offset);
          const bv = luma(b.data, offset);
          sumA += av;
          sumB += bv;
          squareA += av * av;
          squareB += bv * bv;
          product += av * bv;
        }
      }
      const meanA = sumA / samples;
      const meanB = sumB / samples;
      const varianceA = Math.max(0, squareA / samples - meanA ** 2);
      const varianceB = Math.max(0, squareB / samples - meanB ** 2);
      const covariance = product / samples - meanA * meanB;
      total += ((2 * meanA * meanB + c1) * (2 * covariance + c2)) /
        ((meanA ** 2 + meanB ** 2 + c1) * (varianceA + varianceB + c2));
      windows++;
      if (left === lastX) break;
    }
    if (top === lastY) break;
  }
  return Math.min(1, total / windows);
}
