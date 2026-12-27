import { ageOn, daysBetween } from "./everyday";

interface AgeRule {
  cutOff: Date;
  min?: number;
  max?: number;
  relax: number;
}

const validYears = (years: number) => Number.isInteger(years) && years >= 0 && years <= 150;

export function ageLimit(birth: Date, { cutOff, min, max, relax }: AgeRule) {
  const age = ageOn(birth, cutOff);
  if (min === undefined && max === undefined) throw new RangeError("Enter a lowest or highest age.");
  if (![min ?? 0, max ?? 0, relax].every(validYears)) {
    throw new RangeError("Enter whole years from 0 to 150.");
  }
  if (min !== undefined && max !== undefined) {
    if (min > max) throw new RangeError("The lowest age cannot be above the highest age.");
    if (min === max && relax === 0) throw new RangeError("The highest age must be above the lowest age after adding any extra years.");
  }

  function latestBirthday(years: number) {
    const year = cutOff.getFullYear() - years;
    const month = cutOff.getMonth();
    const day = cutOff.getDate();
    const lastDay = new Date(cutOff);
    lastDay.setFullYear(cutOff.getFullYear(), month + 1, 0);
    const date = new Date(cutOff);
    // At the end of a month, birthdays clamped to that day also count.
    if (day === lastDay.getDate()) date.setFullYear(year, month + 1, 0);
    else date.setFullYear(year, month, day);
    return date;
  }

  const from = max === undefined ? undefined : latestBirthday(max + relax);
  from?.setDate(from.getDate() + 1);
  const to = min === undefined ? undefined : latestBirthday(min);
  const result: "ok" | "old" | "young" = from && daysBetween(birth, from) > 0 ? "old"
    : to && daysBetween(to, birth) > 0 ? "young" : "ok";
  return { result, age, from, to };
}

const randomRange = 2 ** 32;

function randomIndex(size: number) {
  const sample = new Uint32Array(1);
  const bound = randomRange - (randomRange % size);
  do {
    crypto.getRandomValues(sample);
  } while (sample[0] >= bound);
  return sample[0] % size;
}

export function randomNumber(from: number, to: number) {
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < -1_000_000_000 || to > 1_000_000_000 || from > to) {
    throw new RangeError("Enter whole numbers between -1,000,000,000 and 1,000,000,000, from lowest to highest.");
  }
  return from + randomIndex(to - from + 1);
}

export function shuffle<T>(items: readonly T[]) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomIndex(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function pickRandom<T>(items: readonly T[], count: number) {
  if (!Number.isInteger(count) || count < 1 || count > items.length) {
    throw new RangeError("Choose at least one pick and no more than the number of entries.");
  }
  return shuffle(items).slice(0, count);
}

export function splitTeams<T>(items: readonly T[], count: number) {
  if (!Number.isInteger(count) || count < 2 || count > items.length) {
    throw new RangeError("Choose at least two teams and no more than the number of entries.");
  }
  const teams = Array.from({ length: count }, () => [] as T[]);
  shuffle(items).forEach((item, i) => teams[i % count].push(item));
  return teams;
}

export function clockText(ms: number, hundredths = false) {
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  const clock = `${hours ? `${hours}:${pad(minutes)}` : minutes}:${pad(totalSeconds % 60)}`;
  return hundredths ? `${clock}.${pad(Math.floor(ms / 10) % 100)}` : clock;
}

export function countdown(exam: Date, today: Date) {
  const days = daysBetween(today, exam);
  const elapsed = Math.abs(days);
  return { days, weeks: Math.floor(elapsed / 7), rest: elapsed % 7 };
}
