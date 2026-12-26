import { expect, test } from "vitest";
import { normalizeDiscovery } from "../../src/chat/controller.js";
import { validateGeneratedSummary } from "../../src/services/search/evidence.js";

test("ambiguous recommendations keep explicit caps, ETA and spice", () => {
  const parsed = normalizeDiscovery(
    { action: "clarify", unresolved_terms: [] },
    "something spicy under 275 in 25 minutes",
    false
  );
  expect(parsed).toMatchObject({
    action: "search",
    max_eta: 25,
    min_spice: 3,
    limits: [{ scope: "order", comparison: "lt", amount: 275 }],
  });
  const noPrice = normalizeDiscovery({ action: "search" }, "not spicy in 20 minutes", false);
  expect(noPrice.limits).toBeUndefined();
  expect(noPrice.min_spice).toBeUndefined();
});

test("unresolved exclusions never become open recommendations", () => {
  expect(
    normalizeDiscovery(
      { action: "clarify", unresolved_terms: ["onion"] },
      "a meal under 250 without onion",
      false
    ).action
  ).toBe("clarify");
});

test("food requests with preferences still produce search results", () => {
  expect(
    normalizeDiscovery(
      { action: "set_constraints", dietary_additions: ["jain"] },
      "Jain food for dinner",
      false
    ).action
  ).toBe("search");
  expect(
    normalizeDiscovery({ action: "set_constraints" }, "save my dietary preferences", false).action
  ).toBe("set_constraints");
  expect(normalizeDiscovery({ action: "menu" }, "show vegetarian options", false).action).toBe(
    "search"
  );
});

test("named venues, portions and unit prices stay distinct", () => {
  expect(
    normalizeDiscovery({ action: "clarify" }, "order from Garden Cafe 42, anything popular", false)
  ).toMatchObject({ restaurant_name: "Garden Cafe 42", action: "search" });
  expect(normalizeDiscovery({ action: "add" }, "chicken curry for three", false)).toMatchObject({
    action: "search",
    quantity: 3,
    positive_query: "chicken curry",
  });
  expect(
    normalizeDiscovery(
      { action: "add", limits: [{ amount: 150, scope: "unit", comparison: "lte" }] },
      "add fries for 150",
      false
    ).limits[0].amount
  ).toBe(150);
});

test("model summaries cannot guarantee allergen absence based on menu labels", () => {
  const result = validateGeneratedSummary(
    { selected_evidence_ids: ["r:a"], summary: "This is peanut‑free!" },
    [{ eligible: true, display_name: "Rice", evidence_id: "r:a", price: 130 }]
  );
  expect(result.fallback).toBe(true);
  expect(result.summary).not.toContain("peanut‑free");
});
