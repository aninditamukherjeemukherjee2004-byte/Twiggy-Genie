import { catalogueCollections } from "../../db/indexes.js";
import { activeCatalogue } from "../catalogue/publish.js";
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
export async function search(profile, filters, mode, etaPolicy) {
  const head = await activeCatalogue();
  if (!head) {
    throw Object.assign(new Error("Catalogue unavailable"), { status: 503 });
  }

  const { revision } = head;
  const db = catalogueCollections();
  const query = filters.q?.toLowerCase() ?? "";
  const isAllowed = eligibility(profile, filters);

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

  const groups = venues.map((restaurant) => {
    const travel = travelMinutes(restaurant, profile.address, etaPolicy);
    const items = (dishesByRestaurant.get(restaurant.id) ?? [])
      .filter(
        (dish) =>
          (mode === "restaurants" || dish.name.toLowerCase().includes(query)) &&
          dish.prep_minutes !== null &&
          dish.veg_type !== null &&
          (dish.allergens !== null || (!profile.allergens.length && !filters.allergens?.length)) &&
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
      }))
    ),
    revision,
    notice: ALLERGEN_NOTICE,
  };
}
