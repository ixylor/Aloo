import { describe, it, expect } from "vitest";
import { newNames, sameFiles } from "../../apps/web/src/lib/many-files";

const rules = { find: "", replace: "", prefix: "", suffix: "", letters: "keep" as const, number: undefined, spaces: "keep" as const };

describe("renaming many files", () => {
  it("replaces, adds to the start and end, and keeps the file type", () => {
    expect(newNames(["IMG_001.JPG", "IMG_002.jpg"], { ...rules, find: "IMG_", replace: "Asha-", suffix: "-wedding" })).toEqual(["Asha-001-wedding.JPG", "Asha-002-wedding.jpg"]);
    expect(newNames(["archive.tar.gz", ".profile", "README"], { ...rules, prefix: "old " })).toEqual(["old archive.tar.gz", "old .profile", "old README"]);
    expect(newNames(["a.b.jpg"], { ...rules, find: ".", replace: "-" })).toEqual(["a-b.jpg"]);
  });
  it("numbers in order with leading zeros, on its own or after the name", () => {
    expect(newNames(["x.png", "y.png", "z.jpg"], { ...rules, number: { base: "photo", start: 9, digits: 2 } })).toEqual(["photo-09.png", "photo-10.png", "photo-11.jpg"]);
    expect(newNames(["x.png"], { ...rules, number: { base: "", start: 1, digits: 3 } })).toEqual(["x-001.png"]);
  });
  it("changes letters and spaces, in Hindi too", () => {
    expect(newNames(["My  Photo.PNG"], { ...rules, letters: "lower", spaces: "dash" })).toEqual(["my-photo.PNG"]);
    expect(newNames(["मेरी फोटो.jpg"], { ...rules, spaces: "underscore" })).toEqual(["मेरी_फोटो.jpg"]);
  });
  it("never gives two files one name, or a name computers refuse", () => {
    const same = newNames(["a.jpg", "b.jpg", "C.jpg"], { ...rules, number: undefined, find: "", prefix: "", letters: "keep" }).length; expect(same).toBe(3);
    expect(newNames(["a1.jpg", "a2.jpg", "A3.jpg"], { ...rules, find: "1", replace: "" })).toEqual(["a.jpg", "a2.jpg", "A3.jpg"]);
    expect(newNames(["x1.jpg", "X2.jpg"].map((n) => n), { ...rules, letters: "lower", find: "2", replace: "1" })).toEqual(["x1.jpg", "x1 (2).jpg"]);
    expect(newNames(["a.txt"], { ...rules, prefix: 'b/c:*?"<>|' })).toEqual(["b_c_______a.txt"]);
    expect(newNames(["CON.txt", "abc. .txt"], rules)).toEqual(["CON_.txt", "abc.txt"]);
    expect(newNames(["abc.txt"], { ...rules, find: "abc" })).toEqual(["file.txt"]);
    expect([...newNames([`${"न".repeat(300)}.jpg`], rules)[0]].length).toBeLessThanOrEqual(120);
  });
});

describe("finding the same file twice", () => {
  const file = (path: string, text: string, time = 0) => ({ path, size: text.length, time, text });
  it("compares contents, not names, and reads only files that share a size", async () => {
    const read: string[] = [];
    const hash = async (item: { path: string; text: string }) => { read.push(item.path); return item.text; };
    const files = [file("a.txt", "hello"), file("b/copy.txt", "hello"), file("c.txt", "world"), file("d.txt", "unique one"), file("e.txt", ""), file("f.txt", "")];
    const groups = await sameFiles(files, hash);
    expect(groups.map((group) => group.map((item) => item.path))).toEqual([["a.txt", "b/copy.txt"], ["e.txt", "f.txt"]]);
    expect(read).not.toContain("d.txt"); expect(read).not.toContain("e.txt");
  });
  it("puts the biggest waste first and the oldest file first in each group", async () => {
    const groups = await sameFiles([file("new", "xx", 5), file("old", "xx", 1), file("p", "yyyyyyyy", 2), file("q", "yyyyyyyy", 3)], async (item) => item.text);
    expect(groups.map((group) => group.map((item) => item.path))).toEqual([["p", "q"], ["old", "new"]]);
  });
});
