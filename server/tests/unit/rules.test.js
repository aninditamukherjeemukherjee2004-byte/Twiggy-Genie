import { expect, test } from "vitest";
import { resolveAllergens } from "../../src/services/commerce/allergens.js";
import { buildDeadlines } from "../../src/services/commerce/checkout.js";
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

test("normalizes allergy phrases, synonyms, and typos against tree_nut dishes", () => {
  const treeNutDish = {
    name: "Veg Dum Biryani",
    veg_type: "veg",
    jain_friendly: false,
    allergens: ["tree_nut"],
  };

  for (const phrase of [
    "tree nut allergy",
    "tree_nut allergy",
    "allergic to tree nuts",
    "no tree nuts",
    "tree-nut-free",
    "treenut",
    "nut allergy",
    "I have a severe tree nut allergy",
    "treee nut",
    "tre nut",
    "casheww",
    "almnd",
    "badam and pista",
  ]) {
    expect(eligibility({ diet: "veg", allergens: [phrase] })(treeNutDish)).toBe(false);
    expect(eligibility({ diet: "veg", allergens: [] }, { allergens: [phrase] })(treeNutDish)).toBe(
      false
    );
  }
});

test("fuzzy similarity matches typos and free-text phrases without false positives", () => {
  expect(
    eligibility({ diet: "veg", allergens: ["peanutt", "dary", "gluteen"] })({
      ...food,
      allergens: ["peanut"],
    })
  ).toBe(false);
  expect(
    eligibility({ diet: "veg", allergens: ["dary"] })({
      ...food,
      allergens: ["dairy"],
    })
  ).toBe(false);
  expect(
    eligibility({ diet: "veg", allergens: ["gluteen"] })({
      ...food,
      allergens: ["gluten"],
    })
  ).toBe(false);
  expect(
    eligibility({ diet: "nonveg", allergens: ["shrmp and shellfsh"] })({
      ...food,
      allergens: ["shellfish"],
    })
  ).toBe(false);

  const noMushroom = eligibility({ diet: "veg", allergens: ["mushroom", "onion"] });
  expect(noMushroom({ ...food, allergens: ["tree_nut", "dairy", "peanut"] })).toBe(true);
  expect(noMushroom({ ...food, name: "Mushroom Biryani", allergens: [] })).toBe(false);
});

test("semantic embedding similarity resolves arbitrary unknown phrases to canonical allergens", async () => {
  let embedCalls = 0;
  const mockEmbed = async (texts) => {
    embedCalls += 1;
    return {
      dense: texts.map((t) => {
        const low = t.toLowerCase();
        if (low.includes("tree nut") || low.includes("macadamia") || low.includes("orchard")) {
          return [1, 0, 0, 0];
        }
        if (low.includes("dairy") || low.includes("bovine")) {
          return [0, 1, 0, 0];
        }
        return [0, 0, 1, 0];
      }),
    };
  };

  const resolved = await resolveAllergens(["orchard seed reaction", "bovine milkfat"], {
    embedFn: mockEmbed,
  });
  expect(resolved).toContain("tree nut");
  expect(resolved).toContain("dairy");
  expect(embedCalls).toBe(2);

  const cached = await resolveAllergens(["orchard seed reaction"], { embedFn: mockEmbed });
  expect(cached).toContain("tree nut");
  expect(embedCalls).toBe(2);
});

test("rounded travel plus longest concurrent preparation", () => {
  const policy = { route_factor: 1, speed_kmh: 25 };
  const origin = { lat: 0, lng: 0 };

  expect(travelMinutes(origin, origin, policy)).toBe(0);
  expect(travelMinutes(origin, { lat: 0, lng: 1 }, policy)).toBe(267);
  expect(etaMinutes(7, [10, 20])).toBe(27);
});

test.each([
  [16, 12],
  [1, 0],
  [0, 5],
  [2.5, 7],
])("accept in five seconds, prepare for %i minutes and travel for %i", (prepMinutes, travelMinutes) => {
  const placedAt = new Date("2026-12-26T00:00:00.000Z");
  const stages = buildDeadlines(placedAt, { prepMinutes, travelMinutes });
  const acceptedAt = placedAt.getTime() + 5_000;
  const dispatchAt = acceptedAt + prepMinutes * 60_000;
  expect(stages).toEqual([
    { status: "ACCEPTED", at: new Date(acceptedAt) },
    { status: "PREPARING", at: new Date(acceptedAt) },
    { status: "OUT_FOR_DELIVERY", at: new Date(dispatchAt) },
    { status: "DELIVERED", at: new Date(dispatchAt + travelMinutes * 60_000) },
  ]);
});
