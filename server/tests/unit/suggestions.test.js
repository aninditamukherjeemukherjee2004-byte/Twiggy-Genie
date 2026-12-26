import { expect, test, vi } from "vitest";
import * as commerceSearch from "../../src/services/commerce/search.js";
import { deterministicEvidenceSummary } from "../../src/services/search/evidence.js";
import {
  dishTextSimilarity,
  hybridSearch,
  rankDishesBySimilarityAndRating,
} from "../../src/services/search/retrieve.js";

test("rankDishesBySimilarityAndRating prioritizes query similarity blended with dish and restaurant ratings", () => {
  const dishes = [
    { id: "D1", name: "Cold Coffee", cuisine: "Beverages", restaurantName: "Cafe Brew", rating: 4.9, restaurantRating: 4.8, price: 150 },
    { id: "D2", name: "Dal Makhani Bowl", cuisine: "North Indian", restaurantName: "Thali House", rating: 4.6, restaurantRating: 4.5, price: 240 },
    { id: "D3", name: "Plain Rice", cuisine: "North Indian", restaurantName: "Spice Spot", rating: 3.1, restaurantRating: 3.2, price: 120 },
  ];

  const ranked = rankDishesBySimilarityAndRating(dishes, "thali");
  expect(ranked[0].id).toBe("D2");
  expect(dishTextSimilarity("thali", dishes[1])).toBeGreaterThan(dishTextSimilarity("thali", dishes[0]));
});

test("rankDishesBySimilarityAndRating ranks by dish and restaurant ratings when query is empty or vague", () => {
  const dishes = [
    { id: "D1", name: "Idli", rating: 3.6, restaurantRating: 3.8, price: 100 },
    { id: "D2", name: "Paneer Tikka", rating: 4.8, restaurantRating: 4.7, price: 260 },
    { id: "D3", name: "Rava Upma", rating: 4.3, restaurantRating: 4.2, price: 180 },
  ];

  const ranked = rankDishesBySimilarityAndRating(dishes, "");
  expect(ranked.map((d) => d.id)).toEqual(["D2", "D3", "D1"]);
});

test("deterministicEvidenceSummary gives a warm intro message before suggesting on fallback modes", () => {
  const evidence = [
    {
      evidence_id: "rev1:D1",
      dish_id: "D1",
      display_name: "Rava Upma",
      price: 220,
      rating: 4.6,
      eligible: true,
    },
  ];

  const noExact = deterministicEvidenceSummary(evidence, {
    mode: "add_no_exact_match",
    requested_query: "thali",
    relaxed_filters: [],
    applied_constraints: { diet: "jain", allergens: ["peanut"] },
  });
  expect(noExact.summary).toContain("thali");
  expect(noExact.summary).toContain("Jain-friendly");
  expect(noExact.summary).toContain("Rava Upma");
  expect(noExact.selected_evidence_ids).toEqual(["rev1:D1"]);

  const vague = deterministicEvidenceSummary(evidence, {
    mode: "vague_query",
    requested_query: "order me something for dinner",
    relaxed_filters: [],
    applied_constraints: { diet: "veg", allergens: [] },
  });
  expect(vague.summary).toContain("Rava Upma");
  expect(vague.summary.toLowerCase()).toContain("recommend");
});

test("hybridSearch relaxes price/limit filters on empty results while keeping cuisine, diet, and allergens", async () => {
  const dessertDish = {
    id: "D100",
    name: "Gulab Jamun",
    cuisine: "Desserts",
    restaurantName: "Sweet Spot",
    rating: 4.7,
    restaurantRating: 4.5,
    price: 210,
  };
  const calls = [];
  const spy = vi.spyOn(commerceSearch, "search").mockImplementation(async (_user, filters) => {
    calls.push(filters);
    if (filters.maxPrice !== undefined || filters.limits?.length) {
      return { dishes: [], revision: "rev1" };
    }
    if (filters.cuisine === "Desserts") {
      return { dishes: [dessertDish], revision: "rev1" };
    }
    return { dishes: [dessertDish], revision: "rev1" };
  });

  try {
    const res = await hybridSearch({
      user: { diet: "veg", allergens: ["peanut"], address: { city: "Delhi" } },
      filters: {
        cuisine: "Desserts",
        maxPrice: 150,
        limits: [{ amountPaise: 15000, comparison: "lt", scope: "unit" }],
        allergens: ["peanut"],
      },
      settings: { operations: { eta: { route_factor: 1.2, speed_kmh: 25 } } },
    });

    expect(res.suggestion_mode).toBe("relaxed_filters");
    expect(res.relaxed_filters).toEqual(["price"]);
    expect(res.dishes.map((d) => d.id)).toEqual(["D100"]);

    const fallbackCall = calls[calls.length - 1];
    expect(fallbackCall.cuisine).toBe("Desserts");
    expect(fallbackCall.diet).toBeUndefined();
    expect(fallbackCall.allergens).toEqual(["peanut"]);
    expect(fallbackCall.maxPrice).toBeUndefined();
    expect(fallbackCall.limits).toBeUndefined();
  } finally {
    spy.mockRestore();
  }
});
