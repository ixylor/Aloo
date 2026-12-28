import { formatNumber } from "../../lib/everyday";
import { negativeMarks, percentFromCgpa, percentFromMarks } from "../../lib/money";
import { calculator, element, readNumber } from "../shared/calculator";

const { form, find, input, select, live } = calculator("marks");
const subjects = find<HTMLElement>("#subject-rows");
const template = find<HTMLTemplateElement>("#subject-row");
const add = find<HTMLButtonElement>("#add-subject");
const mode = select("marks-mode");
const percent = (value: number) => `${formatNumber(Math.round(value * 100) / 100)}%`;
const marksHint = "Enter your marks and what each subject is out of.";

function syncSubjects() {
  add.disabled = subjects.childElementCount >= 20;
  for (const button of subjects.querySelectorAll<HTMLButtonElement>("[data-remove]")) {
    button.hidden = subjects.childElementCount === 1;
  }
}

function addSubject() {
  const row = template.content.cloneNode(true) as DocumentFragment;
  const first = row.querySelector<HTMLInputElement>("[data-got]")!;
  subjects.append(row);
  syncSubjects();
  return first;
}

addSubject();
const update = live(() => {
  for (const group of form.querySelectorAll<HTMLElement>("[data-mode]")) {
    group.hidden = group.dataset.mode !== mode.value;
  }
  if (mode.value === "cgpa") {
    const formula = select("cgpa-formula").value;
    find<HTMLElement>("#cgpa-multiplier-field").hidden = formula !== "own";
    const cgpa = readNumber(input("cgpa"), "Enter your CGPA.");
    const multiply = formula === "own"
      ? readNumber(input("cgpa-multiplier"), "Enter your multiplier.")
      : formula === "offset" ? 10 : Number(formula);
    const result = percentFromCgpa(cgpa, { multiply, subtract: formula === "offset" ? 7.5 : 0 });
    const start = formula === "offset" ? `(${formatNumber(cgpa)} − 0.75)` : formatNumber(cgpa);
    return [`${start} × ${formatNumber(multiply)} = `, element("strong", percent(result))];
  }
  if (mode.value === "negative") {
    const hint = "Enter the number of right and wrong answers and the marks for each.";
    const right = readNumber(input("marks-right"), hint);
    const wrong = readNumber(input("marks-wrong"), hint);
    const marks = readNumber(input("marks-gain"), hint);
    const cut = readNumber(input("marks-cut"), hint);
    const left = readNumber(input("marks-left"));
    if (!Number.isSafeInteger(left) || left < 0) throw new Error("Enter a whole number of questions left, zero or more.");
    const { score } = negativeMarks({ right, wrong, marks, cut });
    const working = `(${formatNumber(right)} × ${formatNumber(marks)}) − (${formatNumber(wrong)} × ${formatNumber(cut)}) = `;
    const result = [element("p", working, element("strong", `${formatNumber(score)} marks`))];
    if (input("marks-left").value.trim()) result.push(element("p", `Questions left: ${formatNumber(left)} (0 marks)`));
    return result;
  }
  const rows = [...subjects.children].map((row) => ({
    got: readNumber(row.querySelector<HTMLInputElement>("[data-got]")!, marksHint),
    of: readNumber(row.querySelector<HTMLInputElement>("[data-of]")!, marksHint),
  }));
  const result = percentFromMarks(rows);
  const got = rows.reduce((sum, row) => sum + row.got, 0);
  const of = rows.reduce((sum, row) => sum + row.of, 0);
  return [`${formatNumber(got)} ÷ ${formatNumber(of)} × 100 = `, element("strong", percent(result))];
});

add.addEventListener("click", () => {
  addSubject().focus();
  update();
});
subjects.addEventListener("click", (event) => {
  const button = (event.target as Element).closest("[data-remove]");
  if (!button || subjects.childElementCount === 1) return;
  button.parentElement!.remove();
  syncSubjects();
  add.focus();
  update();
});
