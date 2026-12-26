import { describe, it, expect } from "vitest";
import { maxParts, orderParts, partName, partNumber, splitByCount, splitBySize } from "../../apps/web/src/lib/split-file";

const parts = (plan: ReturnType<typeof splitBySize>) => {
  if ("problem" in plan) throw new Error(plan.problem);
  return plan.parts;
};
const named = (...names: string[]) => names.map((name) => ({ name }));

describe("split file", () => {
  it("names parts with three digits, more when needed", () => {
    expect(partName("movie.bin", 0, 3)).toBe("movie.bin.001");
    expect(partName("a", 11, 12)).toBe("a.012");
    expect(partName("a", 0, 1500)).toBe("a.0001");
  });

  it("splits by part size, the last part holding what is left", () => {
    const list = parts(splitBySize("movie.bin", 250 * 1024, 100 * 1024));
    expect(list).toEqual([
      { name: "movie.bin.001", start: 0, end: 102400 },
      { name: "movie.bin.002", start: 102400, end: 204800 },
      { name: "movie.bin.003", start: 204800, end: 256000 },
    ]);
    expect(parts(splitBySize("x", 200, 100)).length).toBe(2);
  });

  it("splits into a number of nearly equal parts that cover every byte", () => {
    const list = parts(splitByCount("x.zip", 10, 3));
    expect(list.map((part) => part.end - part.start)).toEqual([4, 3, 3]);
    expect(list[0].start).toBe(0);
    expect(list.at(-1)!.end).toBe(10);
    for (let i = 1; i < list.length; i++) expect(list[i].start).toBe(list[i - 1].end);
  });

  it("explains plans that can't work", () => {
    const problem = (plan: ReturnType<typeof splitBySize>) => ("problem" in plan ? plan.problem : "");
    expect(problem(splitBySize("x", 100, null))).toMatch(/Type a part size/);
    expect(problem(splitBySize("x", 100, 0))).toMatch(/Type a part size/);
    expect(problem(splitBySize("x", 100, 100))).toMatch(/already fits in one part/);
    expect(problem(splitBySize("x", 0, 10))).toMatch(/empty/);
    expect(problem(splitBySize("x", 1_000_000, 1))).toMatch(/1,000,000 parts/);
    expect(problem(splitByCount("x", 100, 1))).toMatch(/2 or more/);
    expect(problem(splitByCount("x", 100, 2.5))).toMatch(/whole number/);
    expect(problem(splitByCount("x", 1e6, maxParts + 1))).toMatch(/at most 999/);
    expect(problem(splitByCount("x", 3, 4))).toMatch(/only 3 bytes/);
  });
});

describe("join file parts", () => {
  it("reads the part number at the end of a name", () => {
    expect(partNumber("movie.bin.002")).toEqual({ base: "movie.bin", number: 2 });
    expect(partNumber("archive.7z.0010")).toEqual({ base: "archive.7z", number: 10 });
    expect(partNumber("movie.bin")).toBeNull();
    expect(partNumber(".001")).toBeNull();
  });

  it("puts parts in order and names the result without the number", () => {
    const plan = orderParts(named("movie.bin.003", "movie.bin.001", "movie.bin.002"));
    expect(plan).toEqual({ name: "movie.bin", parts: named("movie.bin.001", "movie.bin.002", "movie.bin.003") });
    const fromZero = orderParts(named("a.1", "a.0"));
    expect("parts" in fromZero && fromZero.parts.map((p) => p.name)).toEqual(["a.0", "a.1"]);
    const wide = orderParts(named("a.010", "a.009", ...Array.from({ length: 8 }, (_, i) => `a.00${i + 1}`)));
    expect("parts" in wide && wide.parts.at(-1)!.name).toBe("a.010");
  });

  it("explains gaps, duplicates, mixed files and names without numbers", () => {
    const problem = (...names: string[]) => {
      const plan = orderParts(named(...names));
      return "problem" in plan ? plan.problem : "";
    };
    expect(problem("m.001", "m.003")).toBe("Part .002 is missing. Add it to put the file back together.");
    expect(problem("m.001", "m.005")).toBe("Parts .002 to .004 are missing. Add them to put the file back together.");
    expect(problem("m.002", "m.003")).toMatch(/Part \.001 is missing/);
    expect(problem("m.001", "m.002", "m.2")).toMatch(/Part \.002 was added twice \(m\.002 and m\.2\)/);
    expect(problem("a.001", "b.002")).toMatch(/different files: a, b/);
    expect(problem("m.001", "notes.txt")).toMatch(/notes\.txt doesn't end in a part number/);
    expect(problem("m.001")).toMatch(/Only one part/);
    expect(problem()).toMatch(/Add the parts/);
  });
});
