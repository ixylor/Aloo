export const percentOf = (percent: number, total: number) => (percent / 100) * total;
export const whatPercent = (part: number, total: number) => total === 0 ? NaN : (part / total) * 100;
export const percentChange = (before: number, after: number) => whatPercent(after - before, before);

const dayMs = 86_400_000;

function utcDate(year: number, month: number, day: number) {
  const date = new Date(0);
  date.setUTCFullYear(year, month, day);
  return date.getTime();
}

function calendarDate(date: Date) {
  return utcDate(date.getFullYear(), date.getMonth(), date.getDate());
}

export function daysBetween(from: Date, to: Date) {
  return (calendarDate(to) - calendarDate(from)) / dayMs;
}

export function ageOn(birth: Date, on: Date) {
  const end = calendarDate(on);
  if (!Number.isFinite(end) || !Number.isFinite(birth.getTime()) || end < calendarDate(birth)) {
    throw new RangeError("Choose a valid date on or after the date of birth.");
  }
  const year = birth.getFullYear();
  const month = birth.getMonth();
  const day = birth.getDate();

  function anniversary(months: number) {
    const lastDay = new Date(utcDate(year, month + months + 1, 0)).getUTCDate();
    return utcDate(year, month + months, Math.min(day, lastDay));
  }

  let months = (on.getFullYear() - year) * 12 + on.getMonth() - month;
  if (anniversary(months) > end) months--;
  return { years: Math.floor(months / 12), months: months % 12, days: (end - anniversary(months)) / dayMs };
}

/** Ages, totals and the next birthday, for the age calculator. */
export function ageDetails(birth: Date, on: Date) {
  const age = ageOn(birth, on);
  const totalDays = daysBetween(birth, on);
  const today = calendarDate(on);
  const month = birth.getMonth();
  const day = birth.getDate();
  // Someone born on 29 February has their birthday on 28 February in other years.
  const birthdayIn = (year: number) => {
    const lastDay = new Date(utcDate(year, month + 1, 0)).getUTCDate();
    return utcDate(year, month, Math.min(day, lastDay));
  };
  let year = on.getFullYear();
  if (birthdayIn(year) < today) year++;
  const next = birthdayIn(year);
  const nextDate = new Date(next);
  return {
    ...age,
    totalDays,
    totalWeeks: Math.floor(totalDays / 7),
    nextBirthday: {
      /** Local date of the next birthday (today if it is the birthday). */
      date: new Date(nextDate.getUTCFullYear(), nextDate.getUTCMonth(), nextDate.getUTCDate()),
      daysAway: (next - today) / dayMs,
      turning: year - birth.getFullYear(),
    },
  };
}

/** Reads a date from an <input type="date"> value (YYYY-MM-DD) as a local date. */
export function parseDateInput(value: string): Date | null {
  const match = /^(\d{4,})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(2000, 0, 1);
  date.setFullYear(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date;
}

/** A local date as YYYY-MM-DD, for <input type="date">. */
export function dateInputValue(date: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${String(date.getFullYear()).padStart(4, "0")}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export interface UnitCategory {
  id: string;
  name: string;
  /** [unit id, label]; the first two are the default "From" and "To". */
  units: ReadonlyArray<readonly [string, string]>;
}

// Each unit's size in the group's base unit (metre, kilogram, byte, square metre, litre, metre per second, second).
const unitGroups: ReadonlyArray<Readonly<Record<string, number>>> = [
  { mm: 0.001, cm: 0.01, m: 1, km: 1000, in: 0.0254, ft: 0.3048, yd: 0.9144, mi: 1609.344, nmi: 1852 },
  { mg: 0.000001, g: 0.001, kg: 1, t: 1000, oz: 0.028349523125, lb: 0.45359237, st: 6.35029318 },
  { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3, tb: 1024 ** 4, pb: 1024 ** 5 },
  {
    mm2: 1e-6, cm2: 1e-4, m2: 1, ha: 10_000, km2: 1e6,
    in2: 0.00064516, ft2: 0.09290304, yd2: 0.83612736, ac: 4046.8564224, mi2: 2589988.110336,
  },
  {
    ml: 0.001, l: 1, m3: 1000, tsp: 0.00492892159375, tbsp: 0.01478676478125, floz: 0.0295735295625,
    cup: 0.2365882365, pt: 0.473176473, qt: 0.946352946, gal: 3.785411784, ukgal: 4.54609,
  },
  { mps: 1, kmh: 1 / 3.6, mph: 0.44704, kn: 1852 / 3600, fps: 0.3048 },
  { ms: 0.001, s: 1, min: 60, h: 3600, d: 86_400, wk: 604_800, yr: 31_556_952 },
];
const temperatures = ["c", "f", "k"];

export const unitCategories: readonly UnitCategory[] = [
  { id: "length", name: "Length", units: [["m", "Metres"], ["ft", "Feet"], ["mm", "Millimetres"], ["cm", "Centimetres"], ["km", "Kilometres"], ["in", "Inches"], ["yd", "Yards"], ["mi", "Miles"], ["nmi", "Nautical miles"]] },
  { id: "mass", name: "Weight", units: [["kg", "Kilograms"], ["lb", "Pounds"], ["mg", "Milligrams"], ["g", "Grams"], ["t", "Tonnes"], ["oz", "Ounces"], ["st", "Stones"]] },
  { id: "temperature", name: "Temperature", units: [["c", "Celsius (°C)"], ["f", "Fahrenheit (°F)"], ["k", "Kelvin (K)"]] },
  { id: "area", name: "Area", units: [["m2", "Square metres"], ["ft2", "Square feet"], ["mm2", "Square millimetres"], ["cm2", "Square centimetres"], ["km2", "Square kilometres"], ["ha", "Hectares"], ["in2", "Square inches"], ["yd2", "Square yards"], ["ac", "Acres"], ["mi2", "Square miles"]] },
  { id: "volume", name: "Volume", units: [["l", "Litres"], ["ml", "Millilitres"], ["m3", "Cubic metres"], ["tsp", "Teaspoons (US)"], ["tbsp", "Tablespoons (US)"], ["floz", "Fluid ounces (US)"], ["cup", "Cups (US)"], ["pt", "Pints (US)"], ["qt", "Quarts (US)"], ["gal", "Gallons (US)"], ["ukgal", "Gallons (UK)"]] },
  { id: "speed", name: "Speed", units: [["kmh", "Kilometres per hour"], ["mph", "Miles per hour"], ["mps", "Metres per second"], ["kn", "Knots"], ["fps", "Feet per second"]] },
  { id: "data", name: "File size", units: [["mb", "Megabytes (MB)"], ["kb", "Kilobytes (KB)"], ["b", "Bytes"], ["gb", "Gigabytes (GB)"], ["tb", "Terabytes (TB)"], ["pb", "Petabytes (PB)"]] },
  { id: "time", name: "Time", units: [["h", "Hours"], ["min", "Minutes"], ["ms", "Milliseconds"], ["s", "Seconds"], ["d", "Days"], ["wk", "Weeks"], ["yr", "Years (365.2425 days)"]] },
];

/** The name for exactly one: "Miles per hour" becomes "Mile per hour". */
export function oneUnit(name: string) {
  return name.replace(/feet/i, (word) => word[0] === "F" ? "Foot" : "foot").replace(/inches/i, (word) => word.slice(0, 4))
    .replace(/^((?:Square |Cubic |Nautical |Fluid )?[A-Za-z]+?)(?<!u)s\b/, "$1");
}

export function convertUnit(value: number, from: string, to: string) {
  from = from.trim().toLowerCase();
  to = to.trim().toLowerCase();
  if (temperatures.includes(from) && temperatures.includes(to)) {
    if (from === to) return value;
    const celsius = from === "f" ? (value - 32) * 5 / 9 : from === "k" ? value - 273.15 : value;
    return to === "f" ? celsius * 9 / 5 + 32 : to === "k" ? celsius + 273.15 : celsius;
  }
  const group = unitGroups.find((units) => Object.hasOwn(units, from) && Object.hasOwn(units, to));
  if (!group) throw new RangeError("Choose two units of the same kind.");
  return value * (group[from] / group[to]);
}

export interface PasswordOptions {
  length: number;
  lower: boolean;
  upper: boolean;
  digits: boolean;
  symbols: boolean;
  /** Leave out characters that are easy to mix up: I l 1 O 0 o. */
  avoidLookAlike?: boolean;
}

const characterSets = {
  lower: "abcdefghijklmnopqrstuvwxyz",
  upper: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  digits: "0123456789",
  symbols: "!@#$%^&*()-_=+[]{};:,.?/",
} satisfies Record<Exclude<keyof PasswordOptions, "length" | "avoidLookAlike">, string>;
const lookAlike = /[Il1O0o]/g;

export function generatePassword(options: PasswordOptions): string {
  const sets = (Object.keys(characterSets) as Array<keyof typeof characterSets>)
    .filter((key) => options[key])
    .map((key) => options.avoidLookAlike ? characterSets[key].replace(lookAlike, "") : characterSets[key]);
  if (!sets.length) throw new RangeError("Choose at least one kind of character.");
  if (!Number.isSafeInteger(options.length) || options.length < sets.length || options.length > 65_536) {
    throw new RangeError("Choose a length that fits all selected character types, up to 65,536.");
  }

  const random = new Uint32Array(64);
  let index = random.length;
  function pick(limit: number) {
    const bound = 2 ** 32 - (2 ** 32 % limit);
    let value: number;
    do {
      if (index === random.length) {
        crypto.getRandomValues(random);
        index = 0;
      }
      value = random[index++];
    } while (value >= bound);
    return value % limit;
  }

  const chars = sets.map((set) => set[pick(set.length)]);
  const pool = sets.join("");
  while (chars.length < options.length) chars.push(pool[pick(pool.length)]);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = pick(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

export function passwordStrength(password: string): "weak" | "fair" | "strong" {
  const distinct = new Set(password).size;
  const length = [...password].length;
  if (length < 8 || distinct < 4) return "weak";
  if (length >= 14 && distinct >= 10) return "strong";
  return "fair";
}

/** Shows a calculated number in plain form: at most 10 significant digits, no exponent for everyday sizes. */
export function formatNumber(value: number, locale?: string) {
  if (!Number.isFinite(value)) return "–";
  if (value !== 0 && (Math.abs(value) >= 1e15 || Math.abs(value) < 1e-6)) {
    return value.toPrecision(6).replace(/\.?0+e/, "e").replace("e+", " × 10^").replace("e-", " × 10^-");
  }
  return new Intl.NumberFormat(locale, { maximumSignificantDigits: 10 }).format(value === 0 ? 0 : value);
}

/** Version 4 (random) UUIDs. */
export function makeUuids(count: number, options: { upper?: boolean; hyphens?: boolean } = {}) {
  if (!Number.isSafeInteger(count) || count < 1 || count > 1000) throw new RangeError("Choose between 1 and 1,000 IDs.");
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    let id: string = crypto.randomUUID();
    if (options.hyphens === false) id = id.replaceAll("-", "");
    out.push(options.upper ? id.toUpperCase() : id);
  }
  return out;
}
