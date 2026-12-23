import { createHash } from "node:crypto";
import { QdrantClient } from "@qdrant/js-client-rest";
import { catalogueCollections } from "../../db/indexes.js";
import { activeCatalogue } from "../catalogue/publish.js";

/**
 * Build untrusted-text-free search text for a dish from approved fields only.
 * Never includes restaurant.description.
 */
export function buildDishSearchText(dish, restaurant) {
  const parts = [
    dish.name,
    restaurant?.name ?? "",
    restaurant?.cuisine ?? "",
    dish.veg_type ?? "",
    dish.jain_friendly ? "jain" : "",
  ];
  return parts.filter(Boolean).join(" ").trim();
}

export function dishContentDigest(text) {
  return createHash("sha256").update(text).digest("hex");
}

function deterministicPointId(revision, dishId) {
  const hex = createHash("sha256").update(`${revision}:${dishId}`).digest("hex").slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Create a QdrantClient if QDRANT_URL is configured.
 */
export function createQdrantClient(settings) {
  if (!settings?.QDRANT_URL || !settings?.QDRANT_COLLECTION_NAME) {
    return null;
  }

  return new QdrantClient({
    url: settings.QDRANT_URL,
    ...(settings.QDRANT_API_KEY ? { apiKey: settings.QDRANT_API_KEY } : {}),
  });
}

/**
 * Ensure the configured Qdrant collection exists with dense + bm25 sparse vectors and payload indexes.
 */
export async function ensureQdrantCollection(client, collectionName, dimensions = 384) {
  const { collections } = await client.getCollections();
  if (!collections.some((c) => c.name === collectionName)) {
    await client.createCollection(collectionName, {
      vectors: { dense: { size: dimensions, distance: "Cosine" } },
      sparse_vectors: { bm25: { modifier: "idf" } },
    });
    for (const [field, schema] of [
      ["revision", "keyword"],
      ["restaurant_id", "keyword"],
      ["city", "keyword"],
      ["veg_type", "keyword"],
      ["jain_friendly", "bool"],
      ["price_paise", "integer"],
    ]) {
      await client.createPayloadIndex(collectionName, {
        field_name: field,
        field_schema: schema,
      });
    }
  }
}

/**
 * Index the active MongoDB catalogue release into Qdrant using the AI embedding worker.
 */
export async function syncCatalogueToQdrant({ settings, qdrantClient, aiEmbedFn }) {
  const head = await activeCatalogue();
  if (!head) {
    throw new Error("No active catalogue release to index");
  }

  const db = catalogueCollections();
  const restaurants = await db.restaurants.find({ revision: head.revision }).toArray();
  const dishes = await db.dishes.find({ revision: head.revision }).toArray();
  const restaurantById = new Map(restaurants.map((r) => [r.id, r]));

  const collection = settings.QDRANT_COLLECTION_NAME;
  const batchSize = 64;
  let indexed = 0;

  for (let i = 0; i < dishes.length; i += batchSize) {
    const batch = dishes.slice(i, i + batchSize);
    const texts = batch.map((dish) => buildDishSearchText(dish, restaurantById.get(dish.restaurant_id)));
    const embedded = await aiEmbedFn(texts);

    if (i === 0) {
      await ensureQdrantCollection(qdrantClient, collection, embedded.dimensions);
    }

    const points = batch.map((dish, idx) => {
      const rest = restaurantById.get(dish.restaurant_id);
      return {
        id: deterministicPointId(head.revision, dish.id),
        vector: {
          dense: embedded.dense[idx],
          bm25: embedded.sparse[idx],
        },
        payload: {
          revision: head.revision,
          dish_id: dish.id,
          restaurant_id: dish.restaurant_id,
          city: rest?.city ?? "",
          veg_type: dish.veg_type,
          jain_friendly: dish.jain_friendly === true,
          price_paise: dish.price_paise,
          content_digest: dishContentDigest(texts[idx]),
          model_version: embedded.model,
        },
      };
    });

    await qdrantClient.upsert(collection, { wait: true, points });
    indexed += points.length;
  }

  return { revision: head.revision, indexed };
}
