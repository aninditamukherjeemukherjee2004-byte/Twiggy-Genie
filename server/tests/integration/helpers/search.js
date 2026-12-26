import { expect } from "vitest";

/**
 * Run integration assertions for restaurant, dish, and menu search endpoints.
 * @param {string} baseUrl
 * @returns {Promise<void>}
 */
export async function checkSearch(baseUrl) {
  const api = `${baseUrl}/api/`;
  const session = await fetch(`${api}eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      diet: "veg",
      city: "Bengaluru",
      allergens: ["groundnut"],
      budget: 343,
    }),
  });
  const { token } = await session.json();
  const headers = { Authorization: `Bearer ${token}` };

  async function getJson(path, status = 200) {
    const res = await fetch(`${api}${path}`, { headers });
    expect(res.status, path).toBe(status);
    return res.json();
  }

  expect((await fetch(`${api}dishes`)).status).toBe(401);

  const found = await getJson("restaurants?q=chaat&cuisine=South%20Indian&minRating=4.7");
  expect(found.restaurants.map((restaurant) => restaurant.id)).toContain("R001");
  expect(JSON.stringify(found)).not.toContain("description");

  const menu = await getJson("restaurants/R001/menu");
  expect(menu.items).toContainEqual(expect.objectContaining({ id: "D0001", price: 343 }));
  expect(menu.restaurant.description).toBeUndefined();

  const result = await getJson("dishes?diet=nonveg&maxPrice=9999&allergens=milk&maxSpice=3");
  expect(result.dishes.length).toBeGreaterThan(0);

  for (const dish of result.dishes) {
    expect(dish.veg_type).toBe("veg");
    expect(dish.price).toBeLessThanOrEqual(343);
    expect(dish.spice_level).toBeLessThanOrEqual(3);
    expect(dish.allergens).not.toContain("peanut");
    expect(dish.allergens).not.toContain("dairy");
    expect(dish.restaurant_id).not.toBe("R013");
  }

  const path = "dishes?restaurantId=R001&q=mysore";
  const dish = (await getJson(path)).dishes.find((item) => item.id === "D0001");
  expect(dish.travelMinutes + dish.prep_minutes).toBe(dish.etaMinutes);
  expect((await getJson(`${path}&maxEta=${dish.etaMinutes}`)).dishes).toContainEqual(dish);
  expect((await getJson(`${path}&maxEta=${dish.etaMinutes - 1}`)).dishes).not.toContainEqual(dish);

  const nonvegSession = await fetch(`${api}eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      diet: "nonveg",
      city: "Bengaluru",
      allergens: [],
      budget: 1000,
    }),
  });
  const { token: nonvegToken } = await nonvegSession.json();
  const vegFiltered = await fetch(`${api}dishes?veg=true`, {
    headers: { Authorization: `Bearer ${nonvegToken}` },
  });
  expect(vegFiltered.status).toBe(200);
  const vegBody = await vegFiltered.json();
  expect(vegBody.dishes.length).toBeGreaterThan(0);
  for (const item of vegBody.dishes) {
    expect(item.veg_type).toBe("veg");
  }

  await getJson("restaurants/R013/menu", 404);
  await getJson("restaurants/R999/menu", 404);
  await getJson("dishes?minSpice=4&maxSpice=2", 400);
  await getJson("restaurants?userId=other", 400);
}
