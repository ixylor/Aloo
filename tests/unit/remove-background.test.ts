import { describe, it, expect } from "vitest";
import { createHistory } from "../../apps/web/src/lib/edit-history";
import { coverRect, outputName, parseColour, previewSize } from "../../apps/web/src/tools/remove-background/settings";

describe("remove background helpers", () => {
  it("keeps a bounded undo history", () => {
    const history = createHistory<{ bytes: number; id: number }>({ steps: 3, bytes: 100 });
    expect(history.canUndo).toBe(false);
    for (let id = 1; id <= 4; id++) history.push({ bytes: 10, id });
    expect(history.undo()?.id).toBe(4);
    expect(history.undo()?.id).toBe(3);
    expect(history.undo()?.id).toBe(2);
    expect(history.undo()).toBeUndefined(); // step 1 was forgotten
    expect(history.redo()?.id).toBe(2);
    history.push({ bytes: 10, id: 5 });
    expect(history.canRedo).toBe(false);
    history.push({ bytes: 95, id: 6 });
    expect(history.undo()?.id).toBe(6);
    expect(history.canUndo).toBe(false);
    history.push({ bytes: 500, id: 7 }); // too big to keep
    expect(history.canUndo).toBe(false);
    history.clear();
    expect(history.bytes).toBe(0);
  });

  it("sizes the preview, places a cover picture, reads colours and names files", () => {
    expect(previewSize(4000, 3000)).toEqual({ width: 960, height: 720 });
    expect(previewSize(300, 200)).toEqual({ width: 300, height: 200 });
    expect(coverRect(100, 50, 50, 50)).toEqual({ x: -25, y: 0, width: 100, height: 50 });
    expect(parseColour("#ff8000")).toEqual([255, 128, 0]);
    expect(parseColour("red")).toBeNull();
    expect(outputName("me.photo.jpeg", "transparent")).toBe("me.photo-no-background.png");
    expect(outputName(".jpg", "white")).toBe(".jpg-new-background.jpg");
  });
});
