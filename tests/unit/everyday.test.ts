import { describe, it, expect } from "vitest";
import {
  percentOf, whatPercent, percentChange, ageOn, daysBetween, convertUnit, generatePassword, passwordStrength,
} from "../../apps/web/src/lib/everyday";

describe("percentage", () => {
  it("computes", () => {
    expect(percentOf(15, 200)).toBe(30);
    expect(whatPercent(45, 60)).toBe(75);
    expect(percentChange(80, 100)).toBe(25);
    expect(percentChange(100, 80)).toBe(-20);
    expect(Number.isNaN(whatPercent(1, 0))).toBe(true);
  });
});

describe("age and dates", () => {
  it("computes exact age in years, months, days", () => {
    expect(ageOn(new Date(2000, 1, 29), new Date(2026, 11, 26))).toEqual({ years: 26, months: 9, days: 27 });
    expect(ageOn(new Date(1990, 5, 15), new Date(2026, 5, 15))).toEqual({ years: 36, months: 0, days: 0 });
    expect(ageOn(new Date(1990, 5, 15), new Date(2026, 5, 14))).toEqual({ years: 35, months: 11, days: 30 });
  });
  it("counts days between dates regardless of DST", () => {
    expect(daysBetween(new Date(2026, 0, 1), new Date(2026, 11, 31))).toBe(364);
    expect(daysBetween(new Date(2026, 2, 1), new Date(2026, 3, 1))).toBe(31);
  });
});

describe("unit converter", () => {
  it("converts length, mass, temperature, data", () => {
    expect(convertUnit(1, "km", "m")).toBeCloseTo(1000);
    expect(convertUnit(12, "in", "cm")).toBeCloseTo(30.48);
    expect(convertUnit(1, "kg", "lb")).toBeCloseTo(2.20462, 4);
    expect(convertUnit(100, "c", "f")).toBeCloseTo(212);
    expect(convertUnit(-40, "f", "c")).toBeCloseTo(-40);
    expect(convertUnit(1, "mb", "kb")).toBeCloseTo(1024);
    expect(() => convertUnit(1, "kg", "m")).toThrow();
  });
});

describe("password generator", () => {
  it("respects length and character sets", () => {
    const p = generatePassword({ length: 24, lower: true, upper: true, digits: true, symbols: false });
    expect(p).toHaveLength(24);
    expect(p).toMatch(/^[A-Za-z0-9]+$/);
    expect(p).toMatch(/[a-z]/); expect(p).toMatch(/[A-Z]/); expect(p).toMatch(/[0-9]/);
  });
  it("is not repetitive", () => {
    const set = new Set(Array.from({ length: 200 }, () => generatePassword({ length: 16, lower: true, upper: true, digits: true, symbols: true })));
    expect(set.size).toBe(200);
  });
  it("throws when no character set is chosen", () => {
    expect(() => generatePassword({ length: 10, lower: false, upper: false, digits: false, symbols: false })).toThrow();
  });
  it("rates strength", () => {
    expect(passwordStrength("abc")).toBe("weak");
    expect(passwordStrength("Tr0ub4dor&3xQ!zp")).toBe("strong");
  });
});
