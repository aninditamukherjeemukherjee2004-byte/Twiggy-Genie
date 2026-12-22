import { expect, test } from "vitest";
import { eligibility, etaMinutes, travelMinutes } from "../../src/services/commerce/rules.js";

const food = { name: "Rice", veg_type: "veg", jain_friendly: true, allergens: [] };

test("both diet constraints must hold", () => {
  const jain = eligibility({ diet: "veg", allergens: [] }, { diet: "jain" });
  expect(jain(food)).toBe(true);
  expect(jain({ ...food, jain_friendly: false })).toBe(false);
  expect(jain({ ...food, veg_type: "egg" })).toBe(false);

  const egg = eligibility({ diet: "eggetarian", allergens: [] }, { diet: "nonveg" });
  expect(egg({ ...food, veg_type: "egg" })).toBe(true);
  expect(egg({ ...food, veg_type: "nonveg" })).toBe(false);
});

test("aliases, session restrictions and explicit name conflicts", () => {
  const allowed = eligibility(
    { diet: "nonveg", allergens: ["Groundnuts", "tree_nut"] },
    { allergens: ["milk", "shrimp", "soya"] }
  );

  for (const name of ["Peanut Chikki", "Paneer Tikka", "Cashew Rice", "Prawn Curry"]) {
    expect(allowed({ ...food, name })).toBe(false);
  }

  for (const label of ["peanut", "tree nuts", "dairy", "shellfish", "soy"]) {
    expect(allowed({ ...food, allergens: [label] })).toBe(false);
  }

  expect(allowed(food)).toBe(true);
});

test("rounded travel plus longest concurrent preparation", () => {
  const policy = { route_factor: 1, speed_kmh: 25 };
  const origin = { lat: 0, lng: 0 };

  expect(travelMinutes(origin, origin, policy)).toBe(0);
  expect(travelMinutes(origin, { lat: 0, lng: 1 }, policy)).toBe(267);
  expect(etaMinutes(7, [10, 20])).toBe(27);
});
