import { expect, it } from "vitest";
import { oneUnit, unitCategories } from "../../apps/web/src/lib/everyday";

it("names exactly one of each unit", () => {
  const one = Object.fromEntries(unitCategories.flatMap(({ units }) => units.map(([id, name]) => [id, oneUnit(name)])));
  expect(one).toMatchObject({ m: "Metre", ft: "Foot", in: "Inch", nmi: "Nautical mile", kg: "Kilogram", st: "Stone", c: "Celsius (°C)", ft2: "Square foot", in2: "Square inch", mi2: "Square mile", m3: "Cubic metre", tsp: "Teaspoon (US)", floz: "Fluid ounce (US)", mph: "Mile per hour", fps: "Foot per second", kn: "Knot", mb: "Megabyte (MB)", yr: "Year (365.2425 days)" });
});
