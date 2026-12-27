export interface InkPoint { x: number; y: number; width: number }
export interface Stroke { colour: string; points: InkPoint[] }
export type Drawing = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export const padWidth = 900;
export const padHeight = 420;

const midpoint = (a: InkPoint, b: InkPoint): InkPoint =>
  ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, width: (a.width + b.width) / 2 });

export function drawStrokePart(context: Drawing, { colour, points }: Stroke, index: number, end = false) {
  const point = points[index];
  context.beginPath();
  if (index === 0) {
    context.fillStyle = colour;
    context.arc(point.x, point.y, point.width / 2, 0, 2 * Math.PI);
    context.fill();
    return;
  }
  const previous = points[index - 1];
  const middle = midpoint(previous, point);
  const start = end ? middle : index === 1 ? previous : midpoint(points[index - 2], previous);
  const finish = end ? point : middle;
  context.strokeStyle = colour;
  context.lineWidth = (start.width + finish.width) / 2;
  context.lineCap = "round";
  context.moveTo(start.x, start.y);
  if (end) context.lineTo(finish.x, finish.y);
  else context.quadraticCurveTo(previous.x, previous.y, finish.x, finish.y);
  context.stroke();
}

export function drawStrokes(context: Drawing, strokes: Stroke[]) {
  for (const stroke of strokes) {
    stroke.points.forEach((_, index) => drawStrokePart(context, stroke, index));
    if (stroke.points.length > 1) drawStrokePart(context, stroke, stroke.points.length - 1, true);
  }
}

export function inkBounds(strokes: Stroke[]) {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const { points } of strokes) {
    const radius = points.reduce((width, point) => Math.max(width, point.width), 0) / 2;
    for (const { x, y } of points) {
      left = Math.min(left, x - radius);
      top = Math.min(top, y - radius);
      right = Math.max(right, x + radius);
      bottom = Math.max(bottom, y + radius);
    }
  }
  return { left, top, width: right - left, height: bottom - top };
}
