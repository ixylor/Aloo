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

const unitGroups: ReadonlyArray<Readonly<Record<string, number>>> = [
  { mm: 0.001, cm: 0.01, m: 1, km: 1000, in: 0.0254, ft: 0.3048, yd: 0.9144, mi: 1609.344 },
  { mg: 0.000001, g: 0.001, kg: 1, t: 1000, oz: 0.028349523125, lb: 0.45359237 },
  { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3, tb: 1024 ** 4, pb: 1024 ** 5 },
];
const temperatures = ["c", "f", "k"];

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
}

const characterSets = {
  lower: "abcdefghijklmnopqrstuvwxyz",
  upper: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  digits: "0123456789",
  symbols: "!@#$%^&*()-_=+[]{};:,.?/",
} satisfies Record<Exclude<keyof PasswordOptions, "length">, string>;

export function generatePassword(options: PasswordOptions): string {
  const sets = (Object.keys(characterSets) as Array<keyof typeof characterSets>)
    .filter((key) => options[key]).map((key) => characterSets[key]);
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
