import { expect } from "vitest";
import { catalogueCollections } from "../../../src/db/indexes.js";
import { activeCatalogue } from "../../../src/services/catalogue/publish.js";

/**
 * Run fault drills and controlled burst load tests:
 * - Concurrent cart mutation vs profile update
 * - Parallel burst searches across isolated users
 * @param {string} baseUrl
 */
export async function checkFailover(baseUrl) {
  const api = `${baseUrl}/api/`;
  const head = await activeCatalogue();
  const vegDish = await catalogueCollections().dishes.findOne({
    revision: head.revision,
    veg_type: "veg",
  });
  expect(vegDish).toBeTruthy();

  const mint = async (diet = "veg") => {
    const res = await fetch(`${api}eval/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        diet,
        city: "Bengaluru",
        allergens: [],
        budget: 2000,
      }),
    });
    expect(res.status).toBe(200);
    return (await res.json()).token;
  };

  // 1. Concurrent add_to_cart + PUT /api/profile race
  const token = await mint("veg");
  const [addRes, profRes] = await Promise.all([
    fetch(`${api}cart/items`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ dish_id: vegDish.id, quantity: 1 }),
    }),
    fetch(`${api}profile`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        diet: "jain",
        allergens: [],
        budget: 2000,
        city: "Bengaluru",
        address: "City centre",
        location_reference: "estimated",
        expected_profile_version: 0,
      }),
    }),
  ]);
  expect([200, 409, 422]).toContain(addRes.status);
  expect(profRes.status).toBe(200);

  // 2. Burst load: 15 concurrent searches across two isolated users
  const tokenVeg = await mint("veg");
  const tokenNonveg = await mint("nonveg");
  const burst = await Promise.all(
    Array.from({ length: 15 }, (_, idx) => {
      const t = idx % 2 === 0 ? tokenVeg : tokenNonveg;
      return fetch(`${api}dishes?q=${encodeURIComponent(vegDish.name.split(" ")[0])}`, {
        headers: { Authorization: `Bearer ${t}` },
      }).then(async (r) => ({ status: r.status, body: await r.json(), isVeg: idx % 2 === 0 }));
    })
  );

  for (const item of burst) {
    expect(item.status).toBe(200);
    if (item.isVeg) {
      expect(item.body.dishes.every((d) => d.veg_type === "veg")).toBe(true);
    }
  }
}
