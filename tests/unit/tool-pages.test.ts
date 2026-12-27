import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { availableTools } from "../../packages/tool-registry/src/index";

const pages = "apps/web/src/pages";
const files = readdirSync(pages).map((name) => name.replace(/\.astro$/, "")).filter((name) => !["index", "404"].includes(name));

describe("tool pages", () => {
  it("every available tool has its own page file, and nothing else does", () => {
    expect(files.sort()).toEqual(availableTools().map(({ id }) => id).sort());
  });

  it("each page brings in only its own tool, so pages don't grow when tools are added", () => {
    for (const id of files) {
      const page = readFileSync(`${pages}/${id}.astro`, "utf8");
      expect(page.match(/from "\.\.\/tools\/([^/]+)\//g), id).toEqual([`from "../tools/${id}/`]);
      expect(page, id).toContain(`<ToolPage id="${id}">`);
    }
  });
});
