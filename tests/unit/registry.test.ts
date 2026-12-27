import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  tools, categories, getTool, searchTools, relatedTools, availableTools,
} from "../../packages/tool-registry/src/index";

describe("tool registry", () => {
  it("has unique ids and routes of the form /<id>", () => {
    const ids = tools.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const t of tools) {
      expect(t.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(t.route).toBe(`/${t.id}`);
      expect(t.name.length).toBeGreaterThan(2);
      expect(t.description.length).toBeGreaterThan(15);
      expect(t.description.length).toBeLessThan(170);
      expect(t.keywords.length).toBeGreaterThan(0);
      expect(t.icon.length).toBeGreaterThan(0);
    }
  });

  it("every tool belongs to a known category, every category has an available tool", () => {
    const catIds = new Set(categories.map((c) => c.id));
    for (const t of tools) expect(catIds.has(t.category)).toBe(true);
    for (const c of categories) expect(tools.some((t) => t.category === c.id)).toBe(true);
  });

  it("related tools exist and do not reference themselves", () => {
    for (const t of tools) {
      for (const r of t.related) {
        expect(getTool(r), `${t.id} -> ${r}`).toBeDefined();
        expect(r).not.toBe(t.id);
      }
    }
  });

  it("lists every planned tool; built ones are available (one tool per round)", () => {
    const must = [
      "compress-image", "resize-image", "convert-image", "crop-image", "photo-for-forms",
      "remove-exif", "file-type-detector", "checksum", "compare-files", "hex-viewer",
      "split-file", "join-files", "encrypt-file", "decrypt-file", "word-counter",
      "case-converter", "json-formatter", "csv-to-json", "json-to-csv", "base64",
      "url-encode", "remove-duplicate-lines", "sort-text", "text-compare",
      "password-generator", "uuid-generator", "percentage-calculator", "age-calculator",
      "unit-converter", "qr-code-generator",
    ];
    for (const id of must) expect(getTool(id), id).toBeDefined();
    // Grows by one each round. A tool is added here only after its tests pass.
    const built = ["watermark-pdf", "page-numbers-pdf", "crop-pdf", "redact-pdf", "pages-per-sheet", "rename-files", "duplicate-files", "age-limit", "random-picker", "timer", "exam-countdown", "meme-maker", "social-size", "blur-background", "signature-maker", "photo-dpi", "increase-image-size", "split-image", "join-images", "round-image", "rate-list", "photo-check", "visiting-cards", "labels", "hide-details", "typing-test", "resume-maker", "marriage-biodata", "gst-calculator", "emi-calculator", "marks-percentage", "amount-in-words", "cash-counter", "favicon-maker", "collage-maker", "watermark-image", "adjust-image", "rotate-flip-image", "compress-image", "photo-for-forms", "joint-photo", "signature-cleaner", "passport-photo-sheet", "print-photos", "id-card-print", "resize-image", "crop-image", "image-color-picker", "convert-image", "remove-exif", "checksum", "file-type-detector", "compare-files", "hex-viewer", "split-file", "join-files", "encrypt-file", "decrypt-file", "word-counter", "case-converter", "json-formatter", "csv-to-json", "json-to-csv", "base64", "url-encode", "remove-duplicate-lines", "sort-text", "text-compare", "percentage-calculator", "age-calculator", "unit-converter", "color-converter", "password-generator", "uuid-generator", "qr-code-generator", "barcode-generator", "zip-files", "extract-zip", "images-to-pdf", "scan-to-pdf", "merge-pdf", "split-pdf", "rotate-pdf", "remove-background", "send-files", "video-to-gif", "trim-audio", "unlock-pdf", "protect-pdf", "repair-pdf", "pdf-remove-details", "compress-pdf", "pdf-to-images", "organize-pdf", "flatten-pdf", "pdf-extract-images", "pdf-to-text", "kruti-dev-to-unicode", "clean-text", "ocr-pdf", "image-to-text", "pdf-to-word", "pdf-to-excel", "pdf-to-powerpoint", "csv-viewer", "text-encoding", "sign-pdf"];
    for (const id of built) expect(getTool(id)?.status, id).toBe("available");
    for (const t of availableTools()) expect(built, `${t.id} is available but not in the built list`).toContain(t.id);
  });

  it("search matches names and keywords, case-insensitively, best match first", () => {
    expect(searchTools("compress")[0].id).toBe("compress-image");
    expect(searchTools("KB").map((t) => t.id)).toContain("compress-image");
    expect(searchTools("50 kb").map((t) => t.id)).toContain("compress-image");
    expect(searchTools("reduce photo size").map((t) => t.id)).toContain("compress-image");
    const kw = (q: string) => tools.filter((t) => [t.name, ...t.keywords].join(" ").toLowerCase().replace(/\s/g, "").includes(q)).map((t) => t.id);
    expect(kw("sha256")).toContain("checksum");
    expect(kw("passport")).toContain("photo-for-forms");
    expect(searchTools("")).toEqual([]);
    expect(searchTools("zzzz-no-such-tool")).toEqual([]);
  });

  it("search excludes tools that are not available", () => {
    for (const t of searchTools("a")) expect(t.status).toBe("available");
  });

  it("relatedTools returns available tools, respects the limit", () => {
    const r = relatedTools("compress-image", 3);
    // Empty until a related tool is built; never more than the limit.
    expect(r.length).toBeLessThanOrEqual(3);
    for (const t of r) expect(t.status).toBe("available");
  });

  it("does not import engines, workers or wasm (stays tiny)", () => {
    const src = readFileSync("packages/tool-registry/src/index.ts", "utf8");
    expect(src).not.toMatch(/import\s.*(engine|worker|\.wasm)/i);
    expect(src).not.toMatch(/import\(/);
  });
});
