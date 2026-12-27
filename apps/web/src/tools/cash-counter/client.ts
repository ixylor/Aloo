import { amountInPaise, amountInWords, cashTotal, denominations, formatRupees } from "../../lib/money";
import { calculator, element, readNumber, resultRows } from "../shared/calculator";

const { form, find, input, live } = calculator("cash-count");
const print = find<HTMLButtonElement>("#cash-print");
const expected = input("cash-expected");
const rows = denominations.map((value) => ({
  value,
  count: input(`cash-${value}`),
  line: find<HTMLElement>(`[data-value="${value}"] [data-line]`),
  printed: find<HTMLElement>(`[data-value="${value}"] .cash-print-count`),
}));

function difference(total: number) {
  const result = element("p");
  result.className = "cash-difference";
  try {
    const target = readNumber(expected);
    if (target < 0) throw new Error("Enter an expected amount of zero or more.");
    const difference = amountInPaise(total) - amountInPaise(target);
    if (difference === 0) result.textContent = "The count matches the expected amount.";
    else result.textContent = `${formatRupees(Math.abs(difference) / 100)} ${difference < 0 ? "short" : "extra"}.`;
  } catch (error) {
    result.textContent = error instanceof Error ? error.message : "Check the expected amount.";
  }
  return result;
}

const update = live(() => {
  const counts: Parameters<typeof cashTotal>[0] = {};
  let invalid = false;
  for (const { value, count, line, printed } of rows) {
    line.textContent = "—";
    printed.textContent = "—";
    try {
      const number = readNumber(count);
      const { total } = cashTotal({ [value]: number });
      counts[value] = number;
      if (count.value.trim()) {
        line.textContent = formatRupees(total);
        printed.textContent = number.toLocaleString("en-IN");
      }
    } catch {
      invalid = true;
    }
  }
  print.disabled = true;
  if (invalid) throw new Error("Enter whole counts of zero or more that fit the cash limit.");
  if (!rows.some(({ count }) => count.value.trim())) {
    readNumber(rows[0].count, "Enter the number of notes and coins you counted.");
  }
  const { total, pieces } = cashTotal(counts);
  const result = [
    resultRows([["Total", element("strong", formatRupees(total))], ["Notes and coins", pieces.toLocaleString("en-IN")]]),
    element("p", amountInWords(total, "en")),
  ];
  if (expected.value.trim()) result.push(difference(total));
  print.disabled = false;
  return result;
});

form.addEventListener("reset", () => setTimeout(() => {
  update();
  rows[0].count.focus();
}, 0));
print.addEventListener("click", () => window.print());
