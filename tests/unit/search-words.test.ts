import { describe, expect, it } from "vitest";
import { getTool } from "../../packages/tool-registry/src/index";
import { plannedMatches, searchIndex } from "../../apps/web/src/lib/home-index";
import words from "../../apps/web/src/lib/search-words.json";

describe("homepage search words", () => {
  it.each(words.phrases)("finds the intended tool for $say", ({ say, tools }) => {
    for (const id of tools) expect(getTool(id), id).toBeDefined();
    expect(searchIndex(say)[0]?.id).toBe(tools[0]);
  });

  it("keeps the common size shortcut and the planned-tool message", () => {
    expect(searchIndex("50 kb").map(({ id }) => id)).toContain("compress-image");
    expect(searchIndex("compare two pdfs")).toEqual([]);
    expect(plannedMatches("compare two pdfs")).toContain("Compare two PDFs");
  });
});
