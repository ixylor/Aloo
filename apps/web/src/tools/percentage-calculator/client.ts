import { formatNumber, percentChange, percentOf, whatPercent } from "../../lib/everyday";

type Answer = string | [before: string, value: string, after: string];

function answer(calc: string, a: number, b: number): Answer {
  const n = (value: number) => formatNumber(value);
  if (calc === "of") return [`${n(a)}% of ${n(b)} is `, n(percentOf(a, b)), ""];
  if (calc === "what") {
    if (b === 0) return "The total can't be 0.";
    return [`${n(a)} is `, `${n(whatPercent(a, b))}%`, ` of ${n(b)}`];
  }
  if (a === 0) return "A change from 0 can't be shown as a percentage.";
  const change = percentChange(a, b);
  if (change === 0) return `From ${n(a)} to ${n(b)} is no change (0%).`;
  const word = change > 0 ? "increase" : "decrease";
  return [`From ${n(a)} to ${n(b)} is a `, `${n(Math.abs(change))}% ${word}`, ` (${change > 0 ? "up" : "down"} ${n(Math.abs(b - a))})`];
}

for (const fieldset of document.querySelectorAll<HTMLFieldSetElement>("#percent [data-calc]")) {
  const [first, second] = fieldset.querySelectorAll("input");
  const output = fieldset.querySelector("output")!;
  const update = () => {
    const a = first.valueAsNumber;
    const b = second.valueAsNumber;
    if (!Number.isFinite(a) || !Number.isFinite(b)) {
      output.textContent = first.value || second.value ? "Type a number in both boxes." : "Fill in both boxes.";
      delete output.dataset.state;
      return;
    }
    const result = answer(fieldset.dataset.calc!, a, b);
    if (typeof result === "string") {
      output.textContent = result;
      delete output.dataset.state;
      return;
    }
    const strong = document.createElement("strong");
    strong.textContent = result[1];
    output.replaceChildren(result[0], strong, result[2]);
    output.dataset.state = "done";
  };
  fieldset.addEventListener("input", update);
  update();
}
document.querySelector("#percent")!.addEventListener("submit", (event) => event.preventDefault());
