import { emi, formatRupees, interest } from "../../lib/money";
import { calculator, element, readNumber, resultRows } from "../shared/calculator";

const { find, input, select, live } = calculator("loan");
const hint = "Enter an amount, rate and time.";

function yearlyTable(years: ReturnType<typeof emi>["years"]) {
  const headings = ["Year", "Paid towards the loan", "Interest", "Balance"].map((label) => {
    const heading = element("th", label);
    heading.scope = "col";
    return heading;
  });
  const rows = years.map(({ year, principal, interest, balance }) =>
    element("tr", element("td", String(year)), ...[principal, interest, balance].map((amount) => element("td", formatRupees(amount)))),
  );
  const wrapper = element("div", element("table",
    element("caption", "Payments by year"),
    element("thead", element("tr", ...headings)),
    element("tbody", ...rows),
  ));
  wrapper.className = "table-scroll";
  wrapper.tabIndex = 0;
  return wrapper;
}

live(() => {
  const mode = select("loan-mode").value;
  find("#loan-label").textContent = mode === "emi" ? "Loan amount (₹)" : "Amount (₹)";
  find<HTMLElement>("#loan-frequency-field").hidden = mode !== "compound";
  const amount = readNumber(input("loan-amount"), hint);
  const rate = readNumber(input("loan-rate"), hint);
  const time = readNumber(input("loan-time"), hint);
  const inYears = select("loan-unit").value === "years";
  if (mode === "emi") {
    const months = inYears ? time * 12 : time;
    const wholeMonths = Math.round(months);
    const loan = emi(amount, rate, Math.abs(wholeMonths - months) < 1e-10 ? wholeMonths : months);
    return [resultRows([
      ["Monthly payment", element("strong", formatRupees(loan.monthly))],
      ["Total interest", formatRupees(loan.interest)],
      ["Total paid", formatRupees(loan.total)],
    ]), yearlyTable(loan.years)];
  }
  const frequency = Number(select("loan-frequency").value) as 1 | 2 | 4 | 12;
  const answer = interest(amount, rate, time, mode === "simple" ? "simple" : frequency, inYears ? "years" : "months");
  return [resultRows([
    ["Total interest", formatRupees(answer.interest)],
    ["Total amount", element("strong", formatRupees(answer.total))],
  ])];
});
