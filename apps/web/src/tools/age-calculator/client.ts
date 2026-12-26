import { ageDetails, dateInputValue, daysBetween, parseDateInput } from "../../lib/everyday";

const number = new Intl.NumberFormat();
const longDate = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "long", year: "numeric" });
const count = (value: number, word: string) => `${number.format(value)} ${word}${value === 1 ? "" : "s"}`;
const $ = <T extends Element>(selector: string) => document.querySelector<T>(selector)!;

const birth = $<HTMLInputElement>("#birth");
const on = $<HTMLInputElement>("#age-on");
const ageResult = $<HTMLOutputElement>("#age-result");
const totals = $<HTMLElement>("#age-totals");
const total = (key: string) => totals.querySelector<HTMLElement>(`[data-total=${key}]`)!;

const today = dateInputValue(new Date());
on.value = today;

function showAge() {
  const born = parseDateInput(birth.value);
  const end = parseDateInput(on.value);
  totals.hidden = true;
  delete ageResult.dataset.state;
  if (!born) { ageResult.textContent = "Choose a date of birth."; return; }
  if (!end) { ageResult.textContent = "Choose the date to work out the age on."; return; }
  if (end < born) { ageResult.textContent = "The date of birth must be on or before the other date."; return; }
  const age = ageDetails(born, end);
  ageResult.textContent = `${count(age.years, "year")}, ${count(age.months, "month")}, ${count(age.days, "day")}`;
  ageResult.dataset.state = "done";
  total("days").textContent = number.format(age.totalDays);
  const spareDays = age.totalDays % 7;
  total("weeks").textContent = number.format(age.totalWeeks) + (spareDays ? ` and ${count(spareDays, "day")}` : "");
  const next = age.nextBirthday;
  total("birthday").textContent = next.daysAway === 0
    ? `Today! Turning ${next.turning}`
    : `In ${count(next.daysAway, "day")}, on ${longDate.format(next.date)} (turning ${next.turning})`;
  totals.hidden = false;
}

const start = $<HTMLInputElement>("#start");
const end = $<HTMLInputElement>("#end");
const includeEnd = $<HTMLInputElement>("#include-end");
const betweenResult = $<HTMLOutputElement>("#between-result");

function showBetween() {
  const from = parseDateInput(start.value);
  const to = parseDateInput(end.value);
  delete betweenResult.dataset.state;
  if (!from || !to) { betweenResult.textContent = "Choose two dates."; return; }
  const raw = daysBetween(from, to);
  const days = Math.abs(raw) + (includeEnd.checked ? 1 : 0);
  const weeks = Math.floor(days / 7);
  const rest = days % 7;
  betweenResult.textContent = count(days, "day")
    + (weeks ? ` (${count(weeks, "week")}${rest ? ` and ${count(rest, "day")}` : ""})` : "")
    + (raw < 0 ? ". The end date is before the start date." : "");
  betweenResult.dataset.state = "done";
}

for (const form of document.querySelectorAll("#age, #between")) form.addEventListener("submit", (event) => event.preventDefault());
$("#age").addEventListener("input", showAge);
$("#between").addEventListener("input", showBetween);
start.value = today;
showAge();
showBetween();
