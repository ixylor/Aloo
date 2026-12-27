import { describe, it, expect } from "vitest";
import { contactText, upiProblem, upiText } from "../../apps/web/src/lib/qr";

describe("UPI payment codes", () => {
  it("makes the link payment apps read, with only the parts that were given", () => {
    expect(upiText({ id: "sharma@okbank", name: "Sharma Store" })).toBe("upi://pay?pa=sharma@okbank&pn=Sharma%20Store&cu=INR");
    expect(upiText({ id: " 9876543210@upi ", name: "Asha & Sons", amount: "1,250.5", note: "Bill #42" }))
      .toBe("upi://pay?pa=9876543210@upi&pn=Asha%20%26%20Sons&am=1250.50&cu=INR&tn=Bill%20%2342");
    expect(upiText({ id: "a.b-c_1@ybl", name: "शर्मा स्टोर" })).toContain(`pn=${encodeURIComponent("शर्मा स्टोर")}`);
  });

  it("checks the UPI ID, name and amount before making a code people will pay to", () => {
    expect(upiProblem({ id: "sharma@okbank", name: "Sharma Store" })).toBe("");
    for (const id of ["sharma", "@bank", "sharma@", "a b@bank", "sharma@bank.com", "sharma@@bank", "x@bank&am=1"]) expect(upiProblem({ id, name: "A" }), id).toMatch(/UPI ID/);
    expect(upiProblem({ id: "sharma@okbank", name: " " })).toMatch(/name/i);
    for (const amount of ["0", "-5", "abc", "1.234", "99999999"]) expect(upiProblem({ id: "sharma@okbank", name: "A", amount }), amount).toMatch(/amount/i);
    expect(upiProblem({ id: "sharma@okbank", name: "A", amount: "" })).toBe("");
    expect(() => upiText({ id: "wrong", name: "A" })).toThrow();
  });
});

describe("contact codes", () => {
  it("makes a contact card phones can save", () => {
    const card = contactText({ name: "Ravi Kumar", phone: "+91 98765 43210", email: "ravi@example.com", organisation: "Kumar, Sons; Co", address: "12 MG Road\nPune" });
    expect(card.split("\r\n")).toEqual([
      "BEGIN:VCARD", "VERSION:3.0", "N:;Ravi Kumar;;;", "FN:Ravi Kumar", "ORG:Kumar\\, Sons\\; Co", "TEL;TYPE=CELL:+919876543210",
      "EMAIL:ravi@example.com", "ADR:;;12 MG Road\\nPune;;;;", "END:VCARD",
    ]);
  });
  it("leaves out what is empty, and needs a name and one way to get in touch", () => {
    expect(contactText({ name: "Ravi", phone: "98765" })).not.toMatch(/EMAIL|ORG|ADR/);
    expect(contactText({ name: "", phone: "98765" })).toBe("");
    expect(contactText({ name: "Ravi" })).toBe("");
  });
  it("can't be tricked into adding other lines", () => {
    expect(contactText({ name: "Ravi\r\nTEL:1", phone: "98765" }).split("\r\n").filter((line) => line.startsWith("TEL"))).toHaveLength(1);
  });
});
