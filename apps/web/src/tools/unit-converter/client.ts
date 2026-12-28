import { convertUnit, formatNumber, unitCategories, oneUnit } from "../../lib/everyday";

const $ = <T extends Element>(selector: string) => document.querySelector<T>(selector)!;
const category = $<HTMLSelectElement>("#unit-category");
const value = $<HTMLInputElement>("#unit-value");
const from = $<HTMLSelectElement>("#unit-from");
const to = $<HTMLSelectElement>("#unit-to");
const result = $<HTMLOutputElement>("#unit-result");

const categoryOf = (unit: string) => unitCategories.find((entry) => entry.units.some(([id]) => id === unit))!;
const labelOf = (unit: string) => categoryOf(unit).units.find(([id]) => id === unit)![1];

/** Shows only the chosen kind of unit in both lists. Both lists hold every unit, so picking any unit still works. */
function useCategory(id: string, keep?: { from?: string; to?: string }) {
  const units = unitCategories.find((entry) => entry.id === id)!.units.map(([unit]) => unit);
  category.value = id;
  for (const select of [from, to]) {
    for (const group of select.querySelectorAll("optgroup")) group.hidden = group.dataset.category !== id;
  }
  if (keep?.to && units.includes(keep.to)) {
    to.value = keep.to;
    from.value = units.find((unit) => unit !== keep.to)!;
  } else {
    from.value = keep?.from && units.includes(keep.from) ? keep.from : units[0];
    to.value = units.find((unit) => unit !== from.value)!;
  }
}

function show() {
  const amount = value.valueAsNumber;
  if (!Number.isFinite(amount)) {
    result.textContent = "Type a number to convert.";
    delete result.dataset.state;
    return;
  }
  const converted = convertUnit(amount, from.value, to.value);
  const strong = document.createElement("strong");
  strong.textContent = formatNumber(converted);
  const named = (number: number, unit: string) => formatNumber(number) === "1" ? oneUnit(labelOf(unit)) : labelOf(unit);
  result.replaceChildren(`${formatNumber(amount)} ${named(amount, from.value)} = `, strong, ` ${named(converted, to.value)}`);
  result.dataset.state = "done";
}

category.addEventListener("change", () => { useCategory(category.value); show(); });
from.addEventListener("change", () => {
  // Picking a unit of another kind switches the kind.
  const kind = categoryOf(from.value).id;
  if (kind !== category.value) useCategory(kind, { from: from.value });
  else if (to.value === from.value) to.value = categoryOf(from.value).units.find(([unit]) => unit !== from.value)![0];
  show();
});
to.addEventListener("change", () => {
  const kind = categoryOf(to.value).id;
  if (kind !== category.value) useCategory(kind, { to: to.value });
  show();
});
value.addEventListener("input", show);
$("#unit-swap").addEventListener("click", () => {
  const swapped = [to.value, from.value];
  [from.value, to.value] = swapped;
  show();
});
$("#convert").addEventListener("submit", (event) => event.preventDefault());

useCategory(category.value);
show();
