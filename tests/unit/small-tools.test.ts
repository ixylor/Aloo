import { describe, it, expect } from "vitest";
import { ageLimit, clockText, countdown, pickRandom, shuffle, splitTeams } from "../../apps/web/src/lib/small-tools";
import { dateInputValue } from "../../apps/web/src/lib/everyday";

const day = (text: string) => { const [y, m, d] = text.split("-").map(Number); return new Date(y, m - 1, d); };

describe("exam age limit", () => {
  const rule = { cutOff: day("2025-08-01"), min: 18, max: 27, relax: 0 };
  it("gives the birth dates that fit, the way notices write them", () => {
    const { from, to } = ageLimit(day("2000-01-01"), rule);
    expect([dateInputValue(from!), dateInputValue(to!)]).toEqual(["1998-08-02", "2007-08-01"]);
  });
  it("includes the first and last allowed day, and not the day outside", () => {
    const check = (birth: string, relax = 0) => ageLimit(day(birth), { ...rule, relax }).result;
    expect(check("1998-08-02")).toBe("ok"); expect(check("1998-08-01")).toBe("old");
    expect(check("2007-08-01")).toBe("ok"); expect(check("2007-08-02")).toBe("young");
    expect(check("1998-08-01", 3)).toBe("ok"); expect(check("1995-08-02", 3)).toBe("ok"); expect(check("1995-08-01", 3)).toBe("old");
  });
  it("works with only one limit, on 29 February, and gives the exact age", () => {
    expect(ageLimit(day("1960-01-01"), { ...rule, max: undefined })).toMatchObject({ result: "ok", from: undefined });
    expect(ageLimit(day("2020-01-01"), { ...rule, min: undefined }).result).toBe("ok");
    const leap = ageLimit(day("2000-02-29"), { cutOff: day("2024-02-29"), min: 18, max: 24, relax: 0 });
    expect(dateInputValue(leap.from!)).toBe("2000-03-01"); expect(leap.result).toBe("old");
    expect(ageLimit(day("2000-01-15"), rule).age).toMatchObject({ years: 25, months: 6, days: 17 });
  });
  it("refuses limits that make no sense", () => {
    for (const bad of [{ min: 30, max: 20 }, { min: -1 }, { relax: 2.5 }, { max: 200 }]) expect(() => ageLimit(day("2000-01-01"), { ...rule, ...bad })).toThrow();
    expect(() => ageLimit(day("2026-01-01"), rule)).toThrow();
  });
});

describe("random picks", () => {
  it("shuffles fairly: every order of three comes up about equally often", () => {
    const seen = new Map<string, number>();
    for (let i = 0; i < 12_000; i++) { const key = shuffle(["a", "b", "c"]).join(""); seen.set(key, (seen.get(key) ?? 0) + 1); }
    expect(seen.size).toBe(6);
    for (const count of seen.values()) { expect(count).toBeGreaterThan(1700); expect(count).toBeLessThan(2300); }
  });
  it("picks different entries, never changes the list, and deals teams evenly", () => {
    const names = Array.from({ length: 10 }, (_, i) => `n${i}`), copy = [...names];
    expect(new Set(pickRandom(names, 4)).size).toBe(4);
    expect(names).toEqual(copy);
    expect(() => pickRandom(names, 11)).toThrow(); expect(() => pickRandom(names, 0)).toThrow();
    const teams = splitTeams(names, 3);
    expect(teams.map((team) => team.length).sort()).toEqual([3, 3, 4]);
    expect(teams.flat().sort()).toEqual([...names].sort());
    expect(() => splitTeams(names, 1)).toThrow(); expect(() => splitTeams(names, 11)).toThrow();
  });
});

describe("time", () => {
  it("writes clock times", () => {
    expect(clockText(0)).toBe("0:00"); expect(clockText(65_000)).toBe("1:05"); expect(clockText(3_661_000)).toBe("1:01:01");
    expect(clockText(65_430, true)).toBe("1:05.43");
  });
  it("counts whole days to an exam by the calendar, not by hours", () => {
    expect(countdown(day("2027-01-10"), new Date(2026, 11, 27, 23, 50))).toEqual({ days: 14, weeks: 2, rest: 0 });
    expect(countdown(day("2026-12-27"), new Date(2026, 11, 27, 8))).toEqual({ days: 0, weeks: 0, rest: 0 });
    expect(countdown(day("2026-12-20"), new Date(2026, 11, 27, 8)).days).toBe(-7);
  });
});
