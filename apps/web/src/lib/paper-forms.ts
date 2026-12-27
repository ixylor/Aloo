export type PaperLanguage = "en" | "hi";
type Fields = Record<string, string>;

const months = {
  en: "January February March April May June July August September October November December".split(" "),
  hi: "जनवरी फ़रवरी मार्च अप्रैल मई जून जुलाई अगस्त सितंबर अक्टूबर नवंबर दिसंबर".split(" "),
};

function dateText(value: string, lang: PaperLanguage) {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!parts) return value;
  const [, y, m, d] = parts;
  const year = Number(y);
  const month = Number(m);
  const day = Number(d);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (!year || month < 1 || month > 12 || day < 1 || day > days[month - 1]) return value;
  return `${day} ${months[lang][month - 1]} ${y}`;
}

export function heightText(text: string, lang: PaperLanguage) {
  const value = text.trim();
  const cm = Number(value);
  if (!/^\d+(?:\.\d+)?$/.test(value) || cm < 50 || cm > 300) return value;
  const inches = Math.round(cm / 2.54);
  const feet = Math.floor(inches / 12);
  return lang === "hi"
    ? `${feet} फुट ${inches % 12} इंच (${value} सेमी)`
    : `${feet} ft ${inches % 12} in (${value} cm)`;
}

export const biodataGroups = {
  personal: { en: "Personal details", hi: "व्यक्तिगत विवरण" },
  family: { en: "Family details", hi: "पारिवारिक विवरण" },
  contact: { en: "Contact", hi: "संपर्क" },
};

export const biodataFields = [
  { id: "name", group: "personal", en: "Name", hi: "नाम" },
  { id: "birthDate", group: "personal", en: "Date of birth", hi: "जन्म तिथि", type: "date" },
  { id: "birthTime", group: "personal", en: "Time of birth", hi: "जन्म का समय" },
  { id: "birthPlace", group: "personal", en: "Place of birth", hi: "जन्म स्थान" },
  { id: "height", group: "personal", en: "Height", hi: "कद", hint: "Enter centimetres or write your height as you usually do." },
  { id: "religion", group: "personal", en: "Religion", hi: "धर्म" },
  { id: "caste", group: "personal", en: "Caste", hi: "जाति" },
  { id: "gotra", group: "personal", en: "Gotra", hi: "गोत्र" },
  { id: "education", group: "personal", en: "Education", hi: "शिक्षा" },
  { id: "job", group: "personal", en: "Occupation", hi: "पेशा" },
  { id: "income", group: "personal", en: "Income", hi: "आय" },
  { id: "father", group: "family", en: "Father's name", hi: "पिता का नाम" },
  { id: "mother", group: "family", en: "Mother's name", hi: "माता का नाम" },
  { id: "siblings", group: "family", en: "Brothers and sisters", hi: "भाई-बहन" },
  { id: "address", group: "contact", en: "Address", hi: "पता", type: "textarea" },
  { id: "phone", group: "contact", en: "Phone number", hi: "फ़ोन नंबर", type: "tel" },
  { id: "email", group: "contact", en: "Email", hi: "ईमेल" },
] satisfies { id: string; group: keyof typeof biodataGroups; en: string; hi: string; type?: string; hint?: string }[];

type PaperRow = [string, string];

export function biodataPage(fields: Fields, lang: PaperLanguage, extra: readonly (readonly [string, string])[] = []) {
  const groups: { title: string; rows: PaperRow[] }[] = [];
  for (const [group, titles] of Object.entries(biodataGroups)) {
    const rows: PaperRow[] = [];
    for (const field of biodataFields) {
      const value = fields[field.id]?.trim();
      if (field.group !== group || !value) continue;
      const formatted = field.id === "birthDate" ? dateText(value, lang)
        : field.id === "height" ? heightText(value, lang) : value;
      rows.push([field[lang], formatted]);
    }
    if (rows.length) groups.push({ title: titles[lang], rows });
  }
  const rows = extra.slice(0, 10).map(([label, value]): PaperRow => [label.trim(), value.trim()])
    .filter(([label, value]) => label && value);
  if (rows.length) groups.push({ title: lang === "hi" ? "अन्य विवरण" : "Other details", rows });
  return { name: fields.name?.trim() ?? "", line: fields.topLine?.trim() ?? "", groups };
}

type Work = Partial<Record<"role" | "place" | "from" | "to" | "notes", string>>;
type Education = Partial<Record<"course" | "place" | "year" | "marks", string>>;
type Resume = Partial<Record<"name" | "phone" | "email" | "address" | "aim" | "skills" | "languages", string>>
  & { work?: Work[]; education?: Education[] };

type ResumeItem = { title: string; place: string; when: string; points: string[] };
type ResumeSection = {
  id: string;
  title: string;
  text?: string;
  items?: ResumeItem[];
  list?: string[];
};

const splitText = (value: string | undefined, separator: string | RegExp) =>
  (value ?? "").split(separator).map((part) => part.trim()).filter(Boolean);

export function resumePage(fields: Resume, lang: PaperLanguage) {
  const sections: ResumeSection[] = [];
  const present = lang === "hi" ? "वर्तमान" : "Present";
  const aim = fields.aim?.trim();
  if (aim) sections.push({ id: "aim", title: lang === "hi" ? "उद्देश्य" : "Career objective", text: aim });

  const work = (fields.work ?? []).map((entry) => {
    const from = entry.from?.trim();
    const to = entry.to?.trim();
    return {
      title: entry.role?.trim() ?? "",
      place: entry.place?.trim() ?? "",
      when: from ? `${from} – ${to || present}` : to ?? "",
      points: splitText(entry.notes, /\r?\n/),
    };
  });
  const education = (fields.education ?? []).map((entry) => ({
    title: entry.course?.trim() ?? "",
    place: entry.place?.trim() ?? "",
    when: entry.year?.trim() ?? "",
    points: entry.marks?.trim() ? [entry.marks.trim()] : [],
  }));
  for (const [id, title, entries] of [
    ["work", lang === "hi" ? "काम का अनुभव" : "Work experience", work],
    ["education", lang === "hi" ? "शिक्षा" : "Education", education],
  ] as const) {
    const items = entries.filter(({ title, place, when, points }) => title || place || when || points.length);
    if (items.length) sections.push({ id, title, items });
  }
  const skills = splitText(fields.skills, ",");
  if (skills.length) sections.push({ id: "skills", title: lang === "hi" ? "कौशल" : "Skills", list: skills });
  const languages = fields.languages?.trim();
  if (languages) sections.push({ id: "languages", title: lang === "hi" ? "भाषाएँ" : "Languages", text: languages });

  const contact = [fields.phone?.trim(), fields.email?.trim(), splitText(fields.address, /\r?\n/).join(", ")]
    .filter((value): value is string => Boolean(value));
  return { name: fields.name?.trim() ?? "", contact, sections };
}
