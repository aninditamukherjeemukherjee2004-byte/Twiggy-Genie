import { Cart } from "../models/index.js";
import { effectiveRestrictions } from "../services/commerce/pricing.js";
import { search } from "../services/commerce/search.js";
import { buildDishEvidence } from "../services/search/evidence.js";

function normalizeCompact(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

// Match an explicit restaurant, dish, and unit price before attempting a cart write.
export function parseNamedAdd(message) {
  const match =
    /^add\s+(.+?)\s*['’]s\s+(.+?)\s+(?:of|for|at)\s+(?:₹\s*|(?:inr|rs\.?)\s+)?(\d+(?:\.\d{1,2})?)\s*(?:rupees?\s+)?to\s+(?:the\s+)?cart[.!]?$/iu.exec(
      message.trim()
    );
  if (!match) return null;
  const [, restaurant, dish, price] = match;
  return { restaurant: restaurant.trim(), dish: dish.trim(), price: Number(price) };
}

export async function findNamedAdd(user, request, etaPolicy) {
  const cart = await Cart.findOne({ userId: user._id });
  const { diet, allergens } = effectiveRestrictions(user, cart?.constraints);
  const result = await search(
    user,
    {
      restaurantName: request.restaurant,
      diet,
      allergens,
      maxPrice: request.price,
    },
    "dishes",
    etaPolicy
  );
  const requestedName = request.dish.toLowerCase();
  return result.dishes
    .filter((dish) => {
      const name = dish.name.toLowerCase();
      return (
        dish.price === request.price &&
        (name === requestedName || name.replace(/\s+\([^)]*\)$/, "") === requestedName)
      );
    })
    .map((dish) => ({
      ...buildDishEvidence(dish, result.revision),
      restaurantName: dish.restaurantName,
    }));
}

/**
 * Resolve natural-language add-to-cart requests against eligible catalogue dishes.
 * Filters by restaurant name mentioned in user text (space/case-insensitive) and
 * exact unit price when supplied via intent.limits.
 */
export async function resolveAddCandidates(
  user,
  { query, userText = "", limits = [], etaPolicy }
) {
  const needle = String(query ?? "").trim();
  if (!needle) return [];

  const cart = await Cart.findOne({ userId: user._id });
  const { diet, allergens } = effectiveRestrictions(user, cart?.constraints);
  const unitLimit = limits.find((limit) => limit.scope === "unit" && typeof limit.amount === "number");
  const result = await search(
    user,
    {
      q: needle,
      diet,
      allergens,
      ...(unitLimit ? { maxPrice: unitLimit.amount } : {}),
    },
    "dishes",
    etaPolicy
  );

  let candidates = result.dishes;
  if (unitLimit) {
    const exactPrice = candidates.filter((dish) => dish.price === unitLimit.amount);
    if (exactPrice.length) {
      candidates = exactPrice;
    }
  }

  const compactMessage = normalizeCompact(userText);
  if (compactMessage) {
    const restaurantMatched = candidates.filter((dish) => {
      const compactRestaurant = normalizeCompact(dish.restaurantName);
      return compactRestaurant.length > 0 && compactMessage.includes(compactRestaurant);
    });
    if (restaurantMatched.length) {
      candidates = restaurantMatched;
    }
  }

  const exactName = candidates.filter(
    (dish) => dish.name.trim().toLowerCase() === needle.toLowerCase()
  );
  if (exactName.length === 1) {
    candidates = exactName;
  }

  return candidates.map((dish) => ({
    ...buildDishEvidence(dish, result.revision),
    restaurantName: dish.restaurantName,
  }));
}
