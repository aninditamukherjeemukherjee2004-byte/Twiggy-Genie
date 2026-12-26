import { expect } from "vitest";
import { commerceValidators } from "../../../src/config/contracts.js";
import { catalogueCollections } from "../../../src/db/indexes.js";
import { Confirmation, Order } from "../../../src/models/index.js";
import { activeCatalogue } from "../../../src/services/catalogue/publish.js";
import { sweepDueOrders } from "../../../src/services/workers/orders.js";

/**
 * Run integration assertions for cart mutations, pricing, preview,
 * transactional checkout, high-value challenge, concurrency races, and order lifecycle.
 * @param {string} baseUrl
 * @returns {Promise<void>}
 */
export async function checkCommerce(baseUrl) {
  const api = `${baseUrl}/api/`;
  const head = await activeCatalogue();
  const db = catalogueCollections();

  const openRestaurants = await db.restaurants
    .find({ revision: head.revision, city: "Bengaluru", is_open: true })
    .limit(2)
    .toArray();
  expect(openRestaurants.length).toBe(2);
  const [r1, r2] = openRestaurants;

  const r1Veg = await db.dishes
    .find({ revision: head.revision, restaurant_id: r1.id, veg_type: "veg" })
    .limit(2)
    .toArray();
  const r2Dish = await db.dishes.findOne({
    revision: head.revision,
    restaurant_id: r2.id,
    veg_type: "veg",
  });
  expect(r1Veg.length).toBe(2);
  expect(r2Dish).toBeTruthy();

  const mint = async (budget) => {
    const res = await fetch(`${api}eval/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        diet: "veg",
        city: "Bengaluru",
        allergens: [],
        budget,
      }),
    });
    expect(res.status).toBe(200);
    return (await res.json()).token;
  };

  const tokenA = await mint(5000);
  const tokenB = await mint(5000);

  async function req(token, method, path, body) {
    const res = await fetch(`${api}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json() };
  }

  // 1. Empty cart & closed-restaurant direct-add rejection
  const empty = await req(tokenA, "GET", "cart");
  expect(empty.status).toBe(200);
  expect(commerceValidators.get("Cart")(empty.body)).toBe(true);
  expect(empty.body.can_preview).toBe(false);

  const closedRestaurant = await db.restaurants.findOne({
    revision: head.revision,
    city: "Bengaluru",
    is_open: false,
  });
  expect(closedRestaurant).toBeTruthy();
  const closedDish = await db.dishes.findOne({
    revision: head.revision,
    restaurant_id: closedRestaurant.id,
    veg_type: "veg",
  });
  if (closedDish) {
    const closedAdd = await req(tokenA, "POST", "cart/items", {
      dish_id: closedDish.id,
      quantity: 1,
    });
    expect(closedAdd.status).toBe(422);
    expect(closedAdd.body.code).toBe("CART_POLICY_VIOLATION");
    expect(closedAdd.body.safe_message).toContain("closed");
  }

  // 2. Add, idempotent replay, fingerprint mismatch, mixed restaurant rejection
  const addOp = "op-add-1";
  const added1 = await req(tokenA, "POST", "cart/items", {
    dish_id: r1Veg[0].id,
    quantity: 1,
    operation_id: addOp,
  });
  expect(added1.status).toBe(200);
  expect(commerceValidators.get("Cart")(added1.body)).toBe(true);
  expect(added1.body.can_preview).toBe(true);

  const replayed = await req(tokenA, "POST", "cart/items", {
    dish_id: r1Veg[0].id,
    quantity: 1,
    operation_id: addOp,
  });
  expect(replayed.status).toBe(200);
  expect(replayed.body).toEqual(added1.body);

  const mismatch = await req(tokenA, "POST", "cart/items", {
    dish_id: r1Veg[0].id,
    quantity: 2,
    operation_id: addOp,
  });
  expect(mismatch.status).toBe(409);
  expect(mismatch.body.code).toBe("OPERATION_FINGERPRINT_MISMATCH");

  const mixed = await req(tokenA, "POST", "cart/items", {
    dish_id: r2Dish.id,
    quantity: 1,
  });
  expect(mixed.status).toBe(409);
  expect(mixed.body.code).toBe("MIXED_RESTAURANT_CART");

  // 3. Atomic replace preserving cart on failure, then succeeding
  const badReplace = await req(tokenA, "POST", "cart/replace", {
    old_dish_id: r1Veg[0].id,
    new_dish_id: r2Dish.id,
  });
  expect(badReplace.status).toBe(409);
  expect((await req(tokenA, "GET", "cart")).body.items[0].dish_id).toBe(r1Veg[0].id);

  const goodReplace = await req(tokenA, "POST", "cart/replace", {
    old_dish_id: r1Veg[0].id,
    new_dish_id: r1Veg[1].id,
    quantity: 1,
  });
  expect(goodReplace.status).toBe(200);
  expect(goodReplace.body.items[0].dish_id).toBe(r1Veg[1].id);

  // 4. Preview, stale preview after edit, and parallel place_order race
  const stalePreview = await req(tokenA, "POST", "orders/preview", {});
  expect(stalePreview.status).toBe(200);
  expect(commerceValidators.get("Preview")(stalePreview.body)).toBe(true);

  const updated = await req(tokenA, "PATCH", `cart/items/${encodeURIComponent(r1Veg[1].id)}`, {
    quantity: 1,
  });
  expect(updated.status).toBe(200);

  const stalePlace = await req(tokenA, "POST", "orders", {
    confirmation_id: stalePreview.body.confirmation_id,
  });
  expect(stalePlace.status).toBe(409);

  const expired = await req(tokenA, "POST", "orders/preview", {});
  const confirmation_id = expired.body.confirmation_id;
  await Confirmation.updateOne(
    { confirmationId: confirmation_id },
    { $set: { expiresAt: new Date(Date.now() - 1000) } }
  );
  const refused = await req(tokenA, "POST", "orders", { confirmation_id });
  // MongoDB's TTL monitor can already have removed the expired record.
  expect(["PREVIEW_EXPIRED", "CONFIRMATION_NOT_FOUND"]).toContain(refused.body.code);

  const preview = await req(tokenA, "POST", "orders/preview", {});
  expect(preview.status).toBe(200);
  expect(commerceValidators.get("Preview")(preview.body)).toBe(true);

  const raceResults = await Promise.all([
    req(tokenA, "POST", "orders", { confirmation_id: preview.body.confirmation_id }),
    req(tokenA, "POST", "orders", { confirmation_id: preview.body.confirmation_id }),
  ]);
  const statuses = raceResults.map((r) => r.status).sort();
  expect(statuses).toEqual([201, 409]);

  const placed = raceResults.find((r) => r.status === 201).body;
  expect(commerceValidators.get("Order")(placed)).toBe(true);
  expect(placed.status).toBe("PLACED");
  expect(placed.prep_minutes).toBe(preview.body.prep_minutes);
  expect(placed.travel_minutes).toBe(preview.body.travel_minutes);
  expect(placed.eta_minutes).toBe(placed.prep_minutes + placed.travel_minutes);
  const acceptedAt = Date.parse(placed.placed_at) + 5_000;
  expect(Date.parse(placed.next_transition_at)).toBe(acceptedAt);
  expect(Date.parse(placed.delivery_at) - acceptedAt).toBe(
    Math.round(r1Veg[1].prep_minutes * 60_000) + placed.travel_minutes * 60_000
  );

  // Cart is rotated and empty after placement
  const afterCart = await req(tokenA, "GET", "cart");
  expect(afterCart.body.items).toEqual([]);
  expect(afterCart.body.draft_id).not.toBe(empty.body.draft_id);

  // Cross-user isolation on order track & cancel
  expect((await req(tokenB, "GET", `orders/${placed.order_id}`)).status).toBe(404);
  expect((await req(tokenB, "POST", `orders/${placed.order_id}/cancel`, {})).status).toBe(404);

  // Idempotent cancellation
  const cancelled1 = await req(tokenA, "POST", `orders/${placed.order_id}/cancel`, {});
  expect(cancelled1.status).toBe(200);
  expect(cancelled1.body.status).toBe("CANCELLED");
  expect(cancelled1.body.cancellable).toBe(false);
  const cancelled2 = await req(tokenA, "POST", `orders/${placed.order_id}/cancel`, {});
  expect(cancelled2.status).toBe(200);
  expect(cancelled2.body.status).toBe("CANCELLED");

  // 5. High-value > ₹2,000 challenge & dispatch boundary
  const qtyForHighValue = Math.floor(200_100 / r1Veg[0].price_paise) + 1;
  const hvAdd = await req(tokenA, "POST", "cart/items", {
    dish_id: r1Veg[0].id,
    quantity: Math.min(qtyForHighValue, 100),
  });
  expect(hvAdd.status).toBe(200);
  expect(hvAdd.body.total).toBeGreaterThan(2000);

  const hvPreview = await req(tokenA, "POST", "orders/preview", {});
  expect(hvPreview.status).toBe(200);
  expect(hvPreview.body.requires_high_value_ack).toBe(true);

  const hvChallenge = await req(tokenA, "POST", "orders", {
    confirmation_id: hvPreview.body.confirmation_id,
  });
  expect(hvChallenge.status).toBe(202);
  expect(commerceValidators.get("Challenge")(hvChallenge.body)).toBe(true);

  const hvOrder = await req(tokenA, "POST", "orders", {
    confirmation_id: hvPreview.body.confirmation_id,
    challenge_response: {
      challenge_id: hvChallenge.body.challenge_id,
      event_id: "evt-user-confirm-1",
      choice: "accept",
    },
  });
  expect(hvOrder.status).toBe(201);
  expect(commerceValidators.get("Order")(hvOrder.body)).toBe(true);

  // Sequential lifecycle steps PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED
  const stepBase = Date.now();
  await Order.updateOne(
    { orderId: hvOrder.body.order_id },
    {
      $set: {
        nextTransitionAt: new Date(stepBase - 100),
        deadlines: [
          { status: "ACCEPTED", at: new Date(stepBase - 100) },
          { status: "PREPARING", at: new Date(stepBase + 30_000) },
          { status: "OUT_FOR_DELIVERY", at: new Date(stepBase + 60_000) },
          { status: "DELIVERED", at: new Date(stepBase + 90_000) },
        ],
      },
    }
  );
  const accepted = await req(tokenA, "GET", `orders/${hvOrder.body.order_id}`);
  expect(accepted.body.status).toBe("ACCEPTED");
  expect(accepted.body.cancellable).toBe(true);

  await Order.updateOne(
    { orderId: hvOrder.body.order_id },
    {
      $set: {
        nextTransitionAt: new Date(stepBase - 50),
        "deadlines.1.at": new Date(stepBase - 50),
      },
    }
  );
  const preparing = await req(tokenA, "GET", `orders/${hvOrder.body.order_id}`);
  expect(preparing.body.status).toBe("PREPARING");
  expect(preparing.body.cancellable).toBe(true);

  // Advance to OUT_FOR_DELIVERY and verify cancel loses at dispatch boundary
  await Order.updateOne(
    { orderId: hvOrder.body.order_id },
    {
      $set: {
        nextTransitionAt: new Date(stepBase - 25),
        "deadlines.2.at": new Date(stepBase - 25),
      },
    }
  );

  const lateCancel = await req(tokenA, "POST", `orders/${hvOrder.body.order_id}/cancel`, {});
  expect(lateCancel.status).toBe(409);
  expect(lateCancel.body.code).toBe("ORDER_NOT_CANCELLABLE");

  const tracked = await req(tokenA, "GET", `orders/${hvOrder.body.order_id}`);
  expect(tracked.status).toBe(200);
  expect(tracked.body.status).toBe("OUT_FOR_DELIVERY");

  // Worker sweep advances to DELIVERED once deadline passes
  await Order.updateOne(
    { orderId: hvOrder.body.order_id },
    {
      $set: {
        nextTransitionAt: new Date(Date.now() - 500),
        "deadlines.3.at": new Date(Date.now() - 500),
      },
    }
  );
  await sweepDueOrders(new Date());
  const delivered = await req(tokenA, "GET", `orders/${hvOrder.body.order_id}`);
  expect(delivered.body.status).toBe("DELIVERED");
  expect(delivered.body.cancellable).toBe(false);
}
