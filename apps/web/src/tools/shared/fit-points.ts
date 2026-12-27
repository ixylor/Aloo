export function fitPoints(preferred: number, minimum: number, fits: (points: number) => boolean) {
  if (fits(preferred)) return { points: preferred, fits: true };
  if (!fits(minimum)) return { points: minimum, fits: false };

  // Find the largest fitting size in half-point steps.
  let low = minimum * 2;
  let high = preferred * 2;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (fits(middle / 2)) low = middle;
    else high = middle;
  }
  return { points: low / 2, fits: true };
}
