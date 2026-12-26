import { catalogueCollections } from "../../db/indexes.js";
import { activeCatalogue } from "../catalogue/publish.js";
import { resolveAllergens } from "./allergens.js";
import { eligibility, etaMinutes, travelMinutes } from "./rules.js";

const ALLERGEN_NOTICE =
  "Catalogue allergen information may be incomplete and cannot rule out cross-contact.";

/**
 * Search active restaurants, dishes, or a single restaurant menu with eligibility filtering.
 * @param {object} profile
 * @param {object} filters
 * @param {"restaurants" | "dishes" | "menu"} mode
 * @param {{ route_factor: number, speed_kmh: number }} etaPolicy
 * @returns {Promise<object | null>}
 */
export async function search(profile, filters, mode, etaPolicy, options = {}) {
  const head = await activeCatalogue();
  if (!head) {
    throw Object.assign(new Error("Catalogue unavailable"), { status: 503 });
  }

  const { revision } = head;
  const db = catalogueCollections();
  const query = filters.q?.toLowerCase() ?? "";
  const effectiveFilters = options.embedFn
    ? {
        ...filters,
        allergens: await resolveAllergens(
          [...profile.allergens, ...(filters.allergens ?? [])],
          { embedFn: options.embedFn }
        ),
      }
    : filters;
  const isAllowed = eligibility(profile, effectiveFilters);

  const restaurants = await db.restaurants
    .find({
      revision,
      city: profile.address.city,
      is_open: true,
      ...(filters.restaurantId && { id: filters.restaurantId }),
      ...(filters.minRating !== undefined && { rating: { $gte: filters.minRating } }),
    })
    .sort({ rating: -1, id: 1 })
    .toArray();

  const venues = restaurants
    .map(({ _id, description: _description, source: _source, ...row }) => row)
    .filter(
      (restaurant) =>
        (!filters.cuisine || restaurant.cuisine.toLowerCase() === filters.cuisine.toLowerCase()) &&
        (!filters.restaurantName ||
          restaurant.name.toLowerCase() === filters.restaurantName.toLowerCase()) &&
        (mode !== "restaurants" || restaurant.name.toLowerCase().includes(query))
    );

  if (mode === "menu" && !venues.length) {
    return null;
  }

  const dishes = await db.dishes
    .find({
      revision,
      restaurant_id: { $in: venues.map((restaurant) => restaurant.id) },
      price_paise: {
        $lte: Math.min(
          profile.budgetPaise,
          filters.maxPrice !== undefined ? Math.round(filters.maxPrice * 100) : profile.budgetPaise
        ),
      },
      ...((filters.minSpice !== undefined || filters.maxSpice !== undefined) && {
        spice_level: {
          ...(filters.minSpice !== undefined && { $gte: filters.minSpice }),
          ...(filters.maxSpice !== undefined && { $lte: filters.maxSpice }),
        },
      }),
    })
    .sort({ id: 1 })
    .toArray();

  const dishesByRestaurant = Map.groupBy(dishes, (dish) => dish.restaurant_id);
  const qty = filters.quantity ?? 1;
  const maxTotalPaise =
    filters.maxTotal !== undefined ? Math.round(filters.maxTotal * 100) : undefined;
  const activeLimits = filters.limits ?? [];

  function passesPriceLimits(dish) {
    const basePaise =
      filters.cartRestaurantId && filters.cartRestaurantId === dish.restaurant_id
        ? (filters.cartSubtotalPaise ?? 0)
        : 0;
    const projectedTotalPaise = basePaise + dish.price_paise * qty;
    if (projectedTotalPaise > profile.budgetPaise) return false;
    if (maxTotalPaise !== undefined && projectedTotalPaise > maxTotalPaise) {
      return false;
    }
    for (const limit of activeLimits) {
      const compare = (actual, cap) => (limit.comparison === "lt" ? actual < cap : actual <= cap);
      if (limit.scope === "unit" && !compare(dish.price_paise, limit.amountPaise)) {
        return false;
      }
      if (limit.scope === "order" && !compare(projectedTotalPaise, limit.amountPaise)) {
        return false;
      }
      if (
        limit.scope === "person" &&
        limit.diners &&
        !compare(projectedTotalPaise, limit.amountPaise * limit.diners)
      ) {
        return false;
      }
    }
    return true;
  }

  const groups = venues.map((restaurant) => {
    const travel = travelMinutes(restaurant, profile.address, etaPolicy);
    const queryMatchesVenue =
      !query ||
      restaurant.name.toLowerCase().includes(query) ||
      restaurant.cuisine.toLowerCase().includes(query);
    const items = (dishesByRestaurant.get(restaurant.id) ?? [])
      .filter(
        (dish) =>
          (mode === "restaurants" ||
            queryMatchesVenue ||
            dish.name.toLowerCase().includes(query)) &&
          dish.prep_minutes !== null &&
          dish.veg_type !== null &&
          (dish.allergens !== null || (!profile.allergens.length && !filters.allergens?.length)) &&
          passesPriceLimits(dish) &&
          isAllowed({
            ...dish,
            veg_type: dish.veg_type,
            jain_friendly: dish.jain_friendly === true,
            allergens: dish.allergens ?? [],
          })
      )
      .map(({ _id, source: _source, price_paise: pricePaise, ...dish }) => ({
        ...dish,
        price: pricePaise / 100,
        travelMinutes: travel,
        etaMinutes: Math.ceil(etaMinutes(travel, [dish.prep_minutes])),
      }))
      .filter((dish) => dish.etaMinutes <= (filters.maxEta ?? Infinity));

    return { restaurant, items };
  });

  if (mode === "menu") {
    return { ...groups[0], revision, notice: ALLERGEN_NOTICE };
  }

  if (mode === "restaurants") {
    return {
      restaurants: groups
        .filter((group) => group.items.length)
        .map(({ restaurant, items }) => ({
          ...restaurant,
          matchingDishes: items.length,
          minPrice: Math.min(...items.map((dish) => dish.price)),
          minEtaMinutes: Math.min(...items.map((dish) => dish.etaMinutes)),
        })),
      revision,
      notice: ALLERGEN_NOTICE,
    };
  }

  return {
    dishes: groups.flatMap((group) =>
      group.items.map((dish) => ({
        ...dish,
        restaurantName: group.restaurant.name,
        restaurantRating: group.restaurant.rating,
        cuisine: group.restaurant.cuisine,
      }))
    ),
    revision,
    notice: ALLERGEN_NOTICE,
  };
}

/**
 * Detect whether a lexical query matched open-city dishes that were excluded
 * specifically by active allergen restrictions or unknown allergen coverage.
 * @param {object} profile
 * @param {object} filters
 * @returns {Promise<{ count: number, allergens: string[], unknown_coverage: boolean, sample_names: string[] } | null>}
 */
export async function findAllergenExclusions(profile, filters) {
  const query = filters.q?.trim().toLowerCase();
  const activeAllergens = [...new Set([...(profile.allergens ?? []), ...(filters.allergens ?? [])])];
  if (!query || !activeAllergens.length) {
    return null;
  }

  const head = await activeCatalogue();
  if (!head) {
    return null;
  }

  const { revision } = head;
  const db = catalogueCollections();
  const restaurants = await db.restaurants
    .find({
      revision,
      city: profile.address.city,
      is_open: true,
      ...(filters.restaurantId && { id: filters.restaurantId }),
      ...(filters.minRating !== undefined && { rating: { $gte: filters.minRating } }),
    })
    .project({ id: 1, cuisine: 1, name: 1 })
    .toArray();

  const venueIds = restaurants
    .filter(
      (restaurant) =>
        (!filters.cuisine || restaurant.cuisine.toLowerCase() === filters.cuisine.toLowerCase()) &&
        (!filters.restaurantName ||
          restaurant.name.toLowerCase() === filters.restaurantName.toLowerCase())
    )
    .map((restaurant) => restaurant.id);

  const matchingVenues = new Set(
    restaurants
      .filter((r) => r.cuisine.toLowerCase().includes(query) || r.name.toLowerCase().includes(query))
      .map((r) => r.id)
  );
  if (!venueIds.length) {
    return null;
  }

  const dishes = await db.dishes
    .find({
      revision,
      restaurant_id: { $in: venueIds },
      price_paise: {
        $lte: Math.min(
          profile.budgetPaise,
          filters.maxPrice !== undefined ? Math.round(filters.maxPrice * 100) : profile.budgetPaise
        ),
      },
    })
    .project({ restaurant_id:1, name: 1, veg_type: 1, jain_friendly: 1, prep_minutes: 1, allergens: 1 })
    .toArray();

  const isDietAllowed = eligibility(
    { diet: profile.diet, allergens: [] },
    { diet: filters.diet, allergens: [] }
  );
  const isAllergenAllowed = eligibility(profile, filters);

  const matchedAllergens = new Set();
  const sampleNames = new Set();
  let count = 0;
  let hasKnownConflict = false;
  let hasUnknownCoverage = false;

  for (const dish of dishes) {
    if (
      (!matchingVenues.has(dish.restaurant_id) && !dish.name.toLowerCase().includes(query)) ||
      dish.prep_minutes === null ||
      dish.veg_type === null
    ) {
      continue;
    }
    const candidate = {
      ...dish,
      veg_type: dish.veg_type,
      jain_friendly: dish.jain_friendly === true,
      allergens: dish.allergens ?? [],
    };
    if (!isDietAllowed(candidate)) {
      continue;
    }
    if (dish.allergens === null) {
      count += 1;
      hasUnknownCoverage = true;
      if (sampleNames.size < 3) sampleNames.add(dish.name);
      continue;
    }
    if (!isAllergenAllowed(candidate)) {
      count += 1;
      hasKnownConflict = true;
      if (sampleNames.size < 3) sampleNames.add(dish.name);
      for (const allergen of dish.allergens) {
        if (!isAllergenAllowed({ ...candidate, name: "", allergens: [allergen] })) {
          matchedAllergens.add(allergen);
        }
      }
    }
  }

  if (!count) {
    return null;
  }

  const finalAllergens = matchedAllergens.size ? [...matchedAllergens].sort() : activeAllergens;
  return {
    count,
    allergens: finalAllergens,
    unknown_coverage: !hasKnownConflict && hasUnknownCoverage,
    sample_names: [...sampleNames],
  };
}
