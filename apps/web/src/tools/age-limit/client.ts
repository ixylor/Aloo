import { parseDateInput } from "../../lib/everyday";
import { ageLimit } from "../../lib/small-tools";

const form = document.querySelector<HTMLFormElement>("#age-limit-form")!;
const input = (id: string) => form.querySelector<HTMLInputElement>(`#${id}`)!;
const result = document.querySelector<HTMLElement>('[aria-label="Result"]')!;
const verdict = document.querySelector<HTMLElement>("#verdict")!;
const exact = document.querySelector<HTMLElement>("#exact-age")!;
const range = document.querySelector<HTMLElement>("#birth-range")!;
const dateText = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" });
const statuses = {
  ok: "Within the age limit",
  old: "Over the age limit",
  young: "Below the age limit",
};
const count = (value: number, unit: string) => `${value} ${unit}${value === 1 ? "" : "s"}`;

function showResult() {
  delete result.dataset.state;
  exact.textContent = "";
  range.textContent = "";
  const birth = parseDateInput(input("birth").value);
  const cutOff = parseDateInput(input("cut-off").value);
  if (!birth || !cutOff) {
    verdict.textContent = "Choose both dates.";
    return;
  }
  const lowest = input("lowest");
  const highest = input("highest");
  const extra = input("relax");
  if (!form.checkValidity()) {
    verdict.textContent = "Check your dates and enter whole years from 0 to 150.";
    return;
  }
  try {
    const { result: status, age, from, to } = ageLimit(birth, {
      cutOff,
      min: lowest.value ? lowest.valueAsNumber : undefined,
      max: highest.value ? highest.valueAsNumber : undefined,
      relax: extra.value ? extra.valueAsNumber : 0,
    });
    verdict.textContent = statuses[status];
    exact.textContent = `${count(age.years, "year")}, ${count(age.months, "month")}, ${count(age.days, "day")}`;
    range.textContent = from && to ? `Born from ${dateText.format(from)} to ${dateText.format(to)}`
      : from ? `Born on or after ${dateText.format(from)}` : `Born on or before ${dateText.format(to!)}`;
    result.dataset.state = status === "ok" ? "done" : "error";
  } catch (error) {
    verdict.textContent = (error as Error).message;
  }
}

form.addEventListener("input", showResult);
form.addEventListener("submit", (event) => {
  event.preventDefault();
  showResult();
});
