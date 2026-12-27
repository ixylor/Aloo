export const maxAmount = 99_99_99_99_999.99;
export const maxLoanMonths = 600;
export const denominations = [500, 200, 100, 50, 20, 10, 5, 2, 1] as const;

type Denomination = (typeof denominations)[number];

// Use a number's decimal spelling so values such as 1.005 round half up.
function fraction(value: number): [bigint, bigint] {
  const [decimal, exponent = "0"] = String(value).split("e");
  const [whole, fractional = ""] = decimal.split(".");
  const numerator = BigInt(whole + fractional);
  const places = fractional.length - Number(exponent);
  return places < 0
    ? [numerator * 10n ** BigInt(-places), 1n]
    : [numerator, 10n ** BigInt(places)];
}

function roundRatio(numerator: bigint, denominator: bigint): number {
  return Number((2n * numerator + denominator) / (2n * denominator));
}

function toPaise(amount: number): number {
  const [n, d] = fraction(amount);
  return roundRatio(n * 100n, d);
}

export function amountInPaise(amount: number): number {
  if (!Number.isFinite(amount) || amount < 0) throw new Error("Enter an amount of zero or more.");
  if (amount > maxAmount) throw new Error("Enter an amount up to ₹99,99,99,99,999.99.");
  return toPaise(amount);
}

function checkRate(rate: number) {
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) throw new Error("Enter a rate from 0 to 100%.");
}

const figures = new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", minimumFractionDigits: 0, maximumFractionDigits: 2,
});
const paiseFigures = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });

export function formatRupees(amount: number): string {
  const rounded = toPaise(Math.abs(amount));
  const formatter = rounded % 100 === 0 ? figures : paiseFigures;
  return formatter.format((amount < 0 ? -rounded : rounded) / 100);
}

export function gst(amount: number, rate: number, way: "add" | "remove") {
  const paise = amountInPaise(amount);
  checkRate(rate);
  const [n, d] = fraction(rate);
  const tax = roundRatio(BigInt(paise) * n, 100n * d + (way === "remove" ? n : 0n));
  const base = way === "add" ? paise : paise - tax;
  return { base: base / 100, tax: tax / 100, total: (base + tax) / 100, half: Math.ceil(tax / 2) / 100 };
}

export function emi(amount: number, rate: number, months: number) {
  const principal = amountInPaise(amount);
  checkRate(rate);
  if (!Number.isInteger(months) || months < 1 || months > maxLoanMonths) {
    throw new Error("Enter a loan time from 1 to 600 whole months.");
  }
  const monthlyRate = rate / 1200;
  const exactPayment = monthlyRate === 0
    ? principal / months
    : principal * monthlyRate / -Math.expm1(-months * Math.log1p(monthlyRate));
  const monthly = Math.round(exactPayment);
  const [rateNum, rateDen] = fraction(rate);
  const years = [];
  let balance = principal;
  let totalInterest = 0;
  let yearPrincipal = 0;
  let yearInterest = 0;
  for (let month = 1; month <= months; month++) {
    const charge = roundRatio(BigInt(balance) * rateNum, 1200n * rateDen);
    const paid = month === months ? balance : Math.min(balance, Math.max(0, monthly - charge));
    balance -= paid;
    yearPrincipal += paid;
    yearInterest += charge;
    totalInterest += charge;
    if (month % 12 === 0 || month === months) {
      years.push({ year: Math.ceil(month / 12), principal: yearPrincipal / 100, interest: yearInterest / 100, balance: balance / 100 });
      yearPrincipal = 0;
      yearInterest = 0;
    }
  }
  return { monthly: monthly / 100, total: (principal + totalInterest) / 100, interest: totalInterest / 100, years };
}

export function interest(
  amount: number, rate: number, time: number, frequency: "simple" | 1 | 2 | 4 | 12,
  unit: "years" | "months" = "years",
) {
  const principal = amountInPaise(amount);
  checkRate(rate);
  const unitsPerYear = unit === "months" ? 12 : 1;
  if (!Number.isFinite(time) || time <= 0 || time > maxLoanMonths / 12 * unitsPerYear) {
    throw new Error("Enter a time above zero and up to 50 years.");
  }
  const [rateNum, rateDen] = fraction(rate);
  const [timeNum, unitDen] = fraction(time);
  const timeDen = unitDen * BigInt(unitsPerYear);
  let earned: number;
  if (frequency === "simple") {
    earned = roundRatio(BigInt(principal) * rateNum * timeNum, 100n * rateDen * timeDen);
  } else {
    const periods = timeNum * BigInt(frequency);
    // Full periods can be worked out from the exact decimal rate.
    if (periods % timeDen === 0n) {
      const count = periods / timeDen;
      const periodBase = 100n * rateDen * BigInt(frequency);
      const denominator = periodBase ** count;
      const growth = (periodBase + rateNum) ** count - denominator;
      earned = roundRatio(BigInt(principal) * growth, denominator);
    } else {
      const periodCount = time * frequency / unitsPerYear;
      earned = Math.round(principal * Math.expm1(periodCount * Math.log1p(rate / (100 * frequency))));
    }
  }
  // Rupee results must still have enough precision to represent each paisa.
  if (principal + earned >= 2 ** 52) throw new Error("Use a smaller amount, rate or time.");
  return { interest: earned / 100, total: (principal + earned) / 100 };
}

export function percentFromMarks(rows: { got: number; of: number }[]): number {
  if (rows.length < 1 || rows.length > 20) throw new Error("Enter marks for 1 to 20 subjects.");
  let got = 0;
  let of = 0;
  for (const row of rows) {
    if (!Number.isFinite(row.of) || row.of <= 0) throw new Error("Enter an Out of mark above zero for each subject.");
    if (!Number.isFinite(row.got) || row.got < 0 || row.got > row.of) {
      throw new Error("Enter marks between zero and the Out of mark for each subject.");
    }
    got += row.got;
    of += row.of;
  }
  if (!Number.isFinite(of)) throw new Error("Enter smaller marks.");
  return got / of * 100;
}

export function percentFromCgpa(cgpa: number, { multiply, subtract = 0 }: { multiply: number; subtract?: number }): number {
  if (!Number.isFinite(cgpa) || cgpa < 0 || cgpa > 10) throw new Error("Enter a CGPA from 0 to 10.");
  if (!Number.isFinite(multiply) || multiply <= 0 || !Number.isFinite(cgpa * multiply - subtract)) {
    throw new Error("Enter a valid multiplier above zero.");
  }
  return cgpa * multiply - subtract;
}

export function negativeMarks({ right, wrong, marks, cut }: { right: number; wrong: number; marks: number; cut: number }) {
  if (![right, wrong].every((n) => Number.isSafeInteger(n) && n >= 0)) {
    throw new Error("Enter whole numbers of right and wrong answers, zero or more.");
  }
  if (![marks, cut].every((n) => Number.isFinite(n) && n >= 0)) {
    throw new Error("Enter zero or more for the marks gained and cut per answer.");
  }
  const gained = right * marks;
  const lost = wrong * cut;
  if (![gained, lost].every(Number.isFinite)) throw new Error("Enter smaller marks.");
  return { gained, lost, score: gained - lost };
}

export function cashTotal(counts: Partial<Record<Denomination, number>>) {
  let total = 0;
  let pieces = 0;
  for (const note of denominations) {
    const count = counts[note] ?? 0;
    if (!Number.isSafeInteger(count) || count < 0) throw new Error("Enter whole counts of zero or more.");
    total += count * note;
    pieces += count;
  }
  if (total > maxAmount) throw new Error("Keep the total at or below ₹99,99,99,99,999.99.");
  return { total, pieces };
}

const englishSmall = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const englishTens = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const hindiSmall = (
  "शून्य एक दो तीन चार पाँच छह सात आठ नौ दस ग्यारह बारह तेरह चौदह पंद्रह सोलह सत्रह अठारह उन्नीस " +
  "बीस इक्कीस बाईस तेईस चौबीस पच्चीस छब्बीस सत्ताईस अट्ठाईस उनतीस तीस इकतीस बत्तीस तैंतीस चौंतीस पैंतीस छत्तीस सैंतीस अड़तीस उनतालीस " +
  "चालीस इकतालीस बयालीस तैंतालीस चवालीस पैंतालीस छियालीस सैंतालीस अड़तालीस उनचास पचास इक्यावन बावन तिरपन चौवन पचपन छप्पन सत्तावन अट्ठावन उनसठ " +
  "साठ इकसठ बासठ तिरसठ चौंसठ पैंसठ छियासठ सड़सठ अड़सठ उनहत्तर सत्तर इकहत्तर बहत्तर तिहत्तर चौहत्तर पचहत्तर छिहत्तर सतहत्तर अठहत्तर उनासी " +
  "अस्सी इक्यासी बयासी तिरासी चौरासी पचासी छियासी सत्तासी अट्ठासी नवासी नब्बे इक्यानवे बानवे तिरानवे चौरानवे पंचानवे छियानवे सत्तानवे अट्ठानवे निन्यानवे"
).split(" ");

function integerWords(value: number, hindi: boolean): string {
  const groups = [
    [1_00_00_000, "crore", "करोड़"],
    [1_00_000, "lakh", "लाख"],
    [1_000, "thousand", "हज़ार"],
    [100, "hundred", "सौ"],
  ] as const;
  for (const [size, en, hi] of groups) {
    if (value < size) continue;
    const head = integerWords(Math.floor(value / size), hindi) + " " + (hindi ? hi : en);
    const rest = value % size;
    return rest ? head + " " + integerWords(rest, hindi) : head;
  }
  if (hindi) return hindiSmall[value];
  if (value < 20) return englishSmall[value];
  const tens = englishTens[Math.floor(value / 10) - 2];
  return value % 10 ? tens + "-" + englishSmall[value % 10] : tens;
}

export function amountInWords(amount: number, lang: "en" | "hi"): string {
  const paise = amountInPaise(amount);
  const rupees = Math.floor(paise / 100);
  const rest = paise % 100;
  const hindi = lang === "hi";
  const words = integerWords(rupees, hindi);
  if (hindi) {
    const coins = rest ? ` और ${integerWords(rest, true)} ${rest === 1 ? "पैसा" : "पैसे"}` : "";
    return `${words} ${rupees === 1 ? "रुपया" : "रुपये"}${coins} मात्र`;
  }
  const coins = rest ? ` and ${integerWords(rest, false)} ${rest === 1 ? "paisa" : "paise"}` : "";
  return `${words[0].toUpperCase()}${words.slice(1)} ${rupees === 1 ? "rupee" : "rupees"}${coins} only`;
}
