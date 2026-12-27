import { parseDateInput } from "../../lib/everyday";
import { countdown } from "../../lib/small-tools";

interface Exam {
  name: string;
  date: string;
}

const limit = 50;
const key = "alloo:exams";
const $ = <T extends HTMLElement>(id: string) => document.querySelector<T>(`#${id}`)!;
const form = $<HTMLFormElement>("exam-form");
const nameInput = $<HTMLInputElement>("exam-name");
const dateInput = $<HTMLInputElement>("exam-date");
const keep = $<HTMLInputElement>("keep-exams");
const exams = $("exams");
const message = $("exam-message");
const dateText = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" });
const count = (value: number, unit: string) => `${value} ${unit}${value === 1 ? "" : "s"}`;

function examDate(value: string) {
  return /^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value) ? parseDateInput(value) : null;
}

function isExam(value: unknown): value is Exam {
  if (typeof value !== "object" || value === null) return false;
  const { name, date } = value as Partial<Exam>;
  return typeof name === "string" && !!name.trim() && name.length <= nameInput.maxLength &&
    typeof date === "string" && examDate(date) !== null;
}

function readSaved(): Exam[] | null {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    return Array.isArray(saved) && saved.length <= limit && saved.every(isExam) ? saved : null;
  } catch {
    return null;
  }
}

const saved = readSaved();
keep.checked = saved !== null;
const list = saved ?? [];
const dayLabels = new Map<HTMLElement, Date>();

function save() {
  try {
    if (keep.checked) localStorage.setItem(key, JSON.stringify(list));
    else localStorage.removeItem(key);
  } catch {
    message.textContent = keep.checked ? "This browser could not save your exams." : "This browser could not clear your saved exams.";
  }
}

function dayText(date: Date, now: Date) {
  const { days, weeks, rest } = countdown(date, now);
  if (days === 0) return "Today";
  if (days < 0) return `${count(-days, "day")} ago`;
  const weeksText = count(weeks, "week") + (rest ? ` and ${count(rest, "day")}` : "");
  return count(days, "day") + (weeks ? ` (${weeksText})` : "");
}

let midnight = 0;
function updateDays() {
  const now = new Date();
  for (const [label, date] of dayLabels) {
    const text = dayText(date, now);
    if (label.textContent !== text) label.textContent = text;
  }
  const next = new Date(now);
  next.setHours(24, 0, 0, 0);
  clearTimeout(midnight);
  midnight = window.setTimeout(updateDays, next.getTime() - now.getTime());
}

function render() {
  list.sort((a, b) => a.date.localeCompare(b.date));
  dayLabels.clear();
  exams.replaceChildren();
  $("no-exams").hidden = list.length > 0;
  for (const [index, exam] of list.entries()) {
    const date = examDate(exam.date)!;
    const row = document.createElement("li");
    const detail = document.createElement("div");
    const name = document.createElement("strong");
    name.textContent = exam.name;
    const time = document.createElement("time");
    time.dateTime = exam.date;
    time.textContent = dateText.format(date);
    const days = document.createElement("div");
    dayLabels.set(days, date);
    detail.append(name, time, days);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "Remove";
    remove.addEventListener("click", () => {
      list.splice(index, 1);
      message.textContent = "Exam removed.";
      if (keep.checked) save();
      render();
      const buttons = exams.querySelectorAll("button");
      (buttons[Math.min(index, buttons.length - 1)] ?? nameInput).focus();
    });
    row.append(detail, remove);
    exams.append(row);
  }
  updateDays();
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const exam = { name: nameInput.value.trim(), date: dateInput.value };
  if (list.length >= limit) {
    message.textContent = "You can add up to 50 exams. Remove one to add another.";
    return;
  }
  if (!isExam(exam)) {
    message.textContent = "Enter an exam name and choose a valid date.";
    return;
  }
  list.push(exam);
  message.textContent = "Exam added.";
  if (keep.checked) save();
  form.reset();
  render();
  nameInput.focus();
});

keep.addEventListener("change", () => {
  message.textContent = "";
  save();
});
document.addEventListener("visibilitychange", updateDays);
window.addEventListener("pageshow", updateDays);
render();
