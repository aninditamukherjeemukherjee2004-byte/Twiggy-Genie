import { createHash } from "node:crypto";
import { catalogueCollections } from "../../db/indexes.js";
import { activeCatalogue } from "../catalogue/publish.js";
import { eligibility, etaMinutes, travelMinutes } from "./rules.js";

const DIET_RANK = { nonveg: 1, eggetarian: 2, veg: 3, jain: 4 };

/**
 * Intersect two dietary levels, returning the stricter one.
 * @param {string} a
 * @param {string} [b]
 * @returns {string}
 */
export function intersectDiet(a, b) {
  if (!b) {
    return a;
  }
  return (DIET_RANK[b] ?? 0) > (DIET_RANK[a] ?? 0) ? b : a;
}

/**
 * Compute effective restrictions by combining user profile and session draft constraints.
 * @param {{ diet: string, allergens: string[] }} profile
 * @param {{ diet?: string, allergens?: string[], limits?: Array<object> }} [constraints]
 */
export function effectiveRestrictions(profile, constraints = {}) {
  return {
    diet: intersectDiet(profile.diet, constraints?.diet),
    allergens: [...new Set([...profile.allergens, ...(constraints?.allergens ?? [])])].sort(),
    limits: constraints?.limits ?? [],
  };
}

function checkLimit(limit, totalPaise, unitPricesPaise) {
  const compare = (actual, cap) => (limit.comparison === "lt" ? actual < cap : actual <= cap);

  if (limit.scope === "order") {
    return compare(totalPaise, limit.amountPaise);
  }
  if (limit.scope === "unit") {
    return unitPricesPaise.every((price) => compare(price, limit.amountPaise));
  }
  if (limit.scope === "person" && limit.diners) {
    return compare(totalPaise, limit.amountPaise * limit.diners);
  }
  return false;
}

/**
 * Serialize stored limits into the public INR Limit schema shape.
 * @param {Array<{ amountPaise: number, comparison: string, scope: string, diners?: number }>} limits
 */
export function serializeLimits(limits) {
  return limits.map((limit) => ({
    amount: limit.amountPaise / 100,
    comparison: limit.comparison,
    scope: limit.scope,
    ...(limit.diners !== undefined ? { diners: limit.diners } : {}),
  }));
}

/**
 * Compute a stable SHA-256 digest of cart items, restaurant, and totals.
 * @param {string | null} restaurantId
 * @param {Array<{ dishId: string, quantity: number, unitPrice: number }>} items
 * @param {number} totalPaise
 */
export function computeCartDigest(restaurantId, items, totalPaise) {
  return createHash("sha256")
    .update(JSON.stringify({ restaurantId, items, totalPaise }))
    .digest("hex");
}

/**
 * Evaluate a cart against the active catalogue, user profile, and session constraints.
 * @param {object} user
 * @param {object} cart
 * @param {{ route_factor: number, speed_kmh: number }} etaPolicy
 * @param {import("mongoose").ClientSession} [session]
 */
export async function evaluateCart(user, cart, etaPolicy, session) {
  const restrictions = effectiveRestrictions(user, cart.constraints);
  const activeLimits = serializeLimits(restrictions.limits);

  if (!cart.items.length) {
    return {
      cart: {
        draft_id: cart.draftId,
        cart_version: cart.version ?? 0,
        restaurant_id: null,
        items: [],
        subtotal: 0,
        charge_lines: [],
        total: 0,
        currency: "INR",
        active_limits: activeLimits,
        blocking_reasons: [],
        can_preview: false,
      },
      totalPaise: 0,
      snapshotItems: [],
      restrictions,
      catalogueRevision: null,
      etaBreakdown: null,
    };
  }

  const head = await activeCatalogue();
  const blockingReasons = [];
  let restaurant = null;
  let dishMap = new Map();

  if (!head) {
    blockingReasons.push("Catalogue unavailable");
  } else {
    const db = catalogueCollections();
    restaurant = await db.restaurants.findOne(
      { revision: head.revision, id: cart.restaurantId },
      { session }
    );
    if (!restaurant) {
      blockingReasons.push("Restaurant unavailable");
    } else if (restaurant.is_open !== true) {
      blockingReasons.push(restaurant.name + " is closed and can’t take orders right now.");
    } else if (restaurant.city.toLowerCase() !== user.address.city.toLowerCase()) {
      blockingReasons.push("Restaurant is outside your delivery city");
    }

    const dishes = await db.dishes
      .find(
        {
          revision: head.revision,
          restaurant_id: cart.restaurantId,
          id: { $in: cart.items.map((item) => item.dishId) },
        },
        { session }
      )
      .toArray();
    dishMap = new Map(dishes.map((dish) => [dish.id, dish]));
  }

  const isAllowed = eligibility(user, {
    diet: restrictions.diet,
    allergens: restrictions.allergens,
  });

  const snapshotItems = [];
  const prepTimes = [];
  let subtotalPaise = 0;

  for (const line of cart.items) {
    const dish = dishMap.get(line.dishId);
    if (!dish) {
      blockingReasons.push(`Dish ${line.dishId} is unavailable in the active catalogue`);
      continue;
    }

    const unitPrice = dish.price_paise;
    const lineTotalPaise = unitPrice * line.quantity;
    subtotalPaise += lineTotalPaise;
    snapshotItems.push({
      dishId: dish.id,
      name: dish.name,
      quantity: line.quantity,
      unitPrice,
    });

    if (dish.prep_minutes === null || dish.veg_type === null) {
      blockingReasons.push(`${dish.name} is missing required preparation or dietary metadata`);
      continue;
    }
    prepTimes.push(dish.prep_minutes);

    if (dish.allergens === null && restrictions.allergens.length > 0) {
      blockingReasons.push(`${dish.name} has unverified allergen coverage`);
      continue;
    }

    const allowed = isAllowed({
      name: dish.name,
      veg_type: dish.veg_type,
      jain_friendly: dish.jain_friendly === true,
      allergens: dish.allergens ?? [],
    });
    if (!allowed) {
      blockingReasons.push(`${dish.name} violates your dietary or allergen restrictions`);
    }
  }

  const totalPaise = subtotalPaise;
  if (totalPaise > user.budgetPaise) {
    blockingReasons.push("Cart total exceeds profile budget");
  }

  const unitPricesPaise = snapshotItems.map((item) => item.unitPrice);
  for (const limit of restrictions.limits) {
    if (!checkLimit(limit, totalPaise, unitPricesPaise)) {
      blockingReasons.push("Cart violates an active spending limit");
      break;
    }
  }

  const travel = restaurant ? travelMinutes(restaurant, user.address, etaPolicy) : 0;
  const prep = prepTimes.length ? Math.max(...prepTimes) : 0;
  const etaBreakdown = restaurant
    ? {
        travelMinutes: travel,
        prepMinutes: Math.ceil(prep),
        etaMinutes: Math.ceil(etaMinutes(travel, prepTimes.length ? prepTimes : [0])),
      }
    : null;

  const uniqueReasons = [...new Set(blockingReasons)];

  return {
    cart: {
      draft_id: cart.draftId,
      cart_version: cart.version ?? 0,
      restaurant_id: cart.restaurantId ?? null,
      items: snapshotItems.map((item) => ({
        dish_id: item.dishId,
        name: item.name,
        quantity: item.quantity,
        unit_price: item.unitPrice / 100,
        line_total: (item.unitPrice * item.quantity) / 100,
      })),
      subtotal: subtotalPaise / 100,
      charge_lines: [],
      total: totalPaise / 100,
      currency: "INR",
      active_limits: activeLimits,
      blocking_reasons: uniqueReasons,
      can_preview: snapshotItems.length > 0 && uniqueReasons.length === 0,
    },
    totalPaise,
    snapshotItems,
    restrictions,
    catalogueRevision: head?.revision ?? null,
    // Scheduling keeps sub-minute precision even when the displayed ETA rounds up.
    exactPrepMinutes: prep,
    etaBreakdown,
  };
}
