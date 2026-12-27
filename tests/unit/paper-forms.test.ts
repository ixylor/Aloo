import { describe, it, expect } from "vitest";
import { biodataFields, biodataPage, heightText, resumePage } from "../../apps/web/src/lib/paper-forms";

describe("marriage biodata", () => {
  it("lists only what was filled, in order, under its group", () => {
    const page = biodataPage({ name: " Asha Sharma ", birthDate: "2000-03-05", height: "163", father: "Ramesh Sharma", phone: "98765 43210", caste: "  " }, "en");
    expect(page.name).toBe("Asha Sharma");
    expect(page.groups.map((group) => group.title)).toEqual(["Personal details", "Family details", "Contact"]);
    expect(page.groups[0].rows).toEqual([["Name", "Asha Sharma"], ["Date of birth", "5 March 2000"], ["Height", "5 ft 4 in (163 cm)"]]);
    expect(page.groups[1].rows).toEqual([["Father's name", "Ramesh Sharma"]]);
    expect(JSON.stringify(page)).not.toMatch(/Caste/);
  });

  it("writes the labels and dates in Hindi, and leaves what was typed alone", () => {
    const page = biodataPage({ name: "आशा शर्मा", birthDate: "2000-03-05", height: "163", father: "Ramesh" }, "hi");
    expect(page.groups[0].title).toBe("व्यक्तिगत विवरण");
    expect(page.groups[0].rows).toEqual([["नाम", "आशा शर्मा"], ["जन्म तिथि", "5 मार्च 2000"], ["कद", "5 फुट 4 इंच (163 सेमी)"]]);
    expect(page.groups[1].rows).toEqual([["पिता का नाम", "Ramesh"]]);
  });

  it("has a label in both languages for every field, and nothing but the name is needed", () => {
    for (const field of biodataFields) { expect(field.en, field.id).toBeTruthy(); expect(field.hi, field.id).toMatch(/[\u0900-\u097f]/); }
    expect(new Set(biodataFields.map((field) => field.id)).size).toBe(biodataFields.length);
    expect(biodataFields.map((field) => field.id)).toEqual(expect.arrayContaining(["name", "birthDate", "birthTime", "birthPlace", "height", "religion", "caste", "gotra", "education", "job", "income", "father", "mother", "siblings", "address", "phone"]));
    expect(biodataPage({}, "en").groups).toEqual([]);
  });

  it("adds the person's own rows, and skips half-empty ones", () => {
    const page = biodataPage({ name: "A" }, "en", [["Hobbies", "Music"], ["", "x"], ["Diet", " "]]);
    expect(page.groups.at(-1)).toEqual({ title: "Other details", rows: [["Hobbies", "Music"]] });
  });

  it("turns centimetres into feet and inches without ever saying 12 inches", () => {
    expect(heightText("152.4", "en")).toBe("5 ft 0 in (152.4 cm)");
    expect(heightText("182", "en")).toBe("6 ft 0 in (182 cm)");
    expect(heightText("5'4\"", "en")).toBe("5'4\"");
    expect(heightText("20", "en")).toBe("20");
  });

  it("keeps a date it can't read exactly as typed", () => {
    expect(biodataPage({ birthDate: "2001-02-30" }, "en").groups[0].rows).toEqual([["Date of birth", "2001-02-30"]]);
  });
});

describe("resume", () => {
  it("puts sections in order and leaves out the empty ones", () => {
    const page = resumePage({
      name: "Ravi Kumar", phone: "98765 43210", email: "ravi@example.com", address: "Pune\nMaharashtra", aim: "", skills: "Tally, MS Office,, Typing 35 wpm ",
      education: [{ course: "B.Com", place: "Pune University", year: "2022", marks: "68%" }, { course: "", place: "", year: "", marks: "" }],
      work: [{ role: "Accounts assistant", place: "Kumar Stores", from: "2022", to: "", notes: "Billing\n\nGST returns" }],
      languages: "Hindi, English",
    }, "en");
    expect(page.name).toBe("Ravi Kumar");
    expect(page.contact).toEqual(["98765 43210", "ravi@example.com", "Pune, Maharashtra"]);
    expect(page.sections.map((section) => section.id)).toEqual(["work", "education", "skills", "languages"]);
    expect(page.sections[0].items).toEqual([{ title: "Accounts assistant", place: "Kumar Stores", when: "2022 – Present", points: ["Billing", "GST returns"] }]);
    expect(page.sections[1].items).toEqual([{ title: "B.Com", place: "Pune University", when: "2022", points: ["68%"] }]);
    expect(page.sections[2].list).toEqual(["Tally", "MS Office", "Typing 35 wpm"]);
  });

  it("puts education first for someone with no work yet, and works in Hindi", () => {
    const page = resumePage({ name: "रवि", aim: "अच्छा काम", education: [{ course: "12वीं", place: "", year: "2024", marks: "" }] }, "hi");
    expect(page.sections.map((section) => [section.id, section.title])).toEqual([["aim", "उद्देश्य"], ["education", "शिक्षा"]]);
    expect(resumePage({ work: [{ role: "क्लर्क", place: "", from: "2020", to: "" }] }, "hi").sections[0].items![0].when).toBe("2020 – वर्तमान");
  });
});
