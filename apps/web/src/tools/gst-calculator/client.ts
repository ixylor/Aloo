import { amountInPaise, formatRupees, gst } from "../../lib/money";
import { calculator, element, readNumber, resultRows } from "../shared/calculator";

const { find, input, select, live } = calculator("gst");
const rate = select("gst-rate");
const ownField = find<HTMLLabelElement>("#gst-own-field");

live(() => {
  ownField.hidden = rate.value !== "own";
  const amount = readNumber(input("gst-amount"), "Enter an amount to work out GST.");
  const percent = ownField.hidden ? Number(rate.value) : readNumber(input("gst-own"), "Enter your GST rate.");
  const way = find<HTMLInputElement>("[name=gst-way]:checked").value === "add" ? "add" : "remove";
  const { base, tax, half, total } = gst(amount, percent, way);
  const split: [string, string][] = select("gst-states").value === "same"
    ? [["CGST", formatRupees(half)], ["SGST", formatRupees((amountInPaise(tax) - amountInPaise(half)) / 100)]]
    : [["IGST", formatRupees(tax)]];
  return [resultRows([
    ["Price without GST", formatRupees(base)],
    ["GST", formatRupees(tax)],
    ...split,
    ["Total", element("strong", formatRupees(total))],
  ])];
});
