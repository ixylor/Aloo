import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { tools } from "../../packages/tool-registry/src/index";

const shapes = new Map([...readFileSync("apps/web/src/components/tool-icons.svg", "utf8").matchAll(/<symbol id="([^"]+)"[^>]*>([\s\S]*?)<\/symbol>/g)].map(([, id, shape]) => [id, shape]));

describe("tool icons", () => {
  it("has one for every tool", () => {
    expect(tools.filter(({ id }) => !shapes.has(id)).map(({ id }) => id)).toEqual([]);
  });
  it("never uses one icon twice within a kind", () => {
    for (const kind of new Set(tools.map(({ category }) => category))) {
      const used = tools.filter(({ category }) => category === kind).map(({ id }) => shapes.get(id));
      expect(new Set(used).size, kind).toBe(used.length);
    }
  });
});
