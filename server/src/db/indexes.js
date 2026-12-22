import mongoose from "mongoose";

/**
 * Return raw MongoDB collections used for catalogue storage.
 * @returns {{ heads: object, releases: object, restaurants: object, dishes: object }}
 */
export function catalogueCollections() {
  const { db } = mongoose.connection;
  if (!db) {
    throw new Error("Database unavailable");
  }

  return {
    heads: db.collection("catalogue_heads"),
    releases: db.collection("catalogue_releases"),
    restaurants: db.collection("catalogue_restaurants"),
    dishes: db.collection("catalogue_dishes"),
  };
}

/**
 * Create required indexes on catalogue collections.
 * @returns {Promise<void>}
 */
export async function createCatalogueIndexes() {
  const { releases, restaurants, dishes } = catalogueCollections();

  await releases.createIndex({ revision: 1 }, { unique: true });
  for (const collection of [restaurants, dishes]) {
    await collection.createIndex({ revision: 1, id: 1 }, { unique: true });
  }

  await restaurants.createIndex({ revision: 1, city: 1, is_open: 1, rating: -1, id: 1 });
  await dishes.createIndex({ revision: 1, restaurant_id: 1, price_paise: 1 });
}
