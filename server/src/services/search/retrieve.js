import { resolveAllergens } from "../commerce/allergens.js";
import { search } from "../commerce/search.js";

/**
 * Merge ranked ID lists using Reciprocal Rank Fusion with deterministic tie-breaking.
 * @param {string[][]} rankedLists
 * @param {number} [k]
 * @returns {string[]}
 */
export function reciprocalRankFusion(rankedLists, k = 60) {
  const scores = new Map();

  for (const list of rankedLists) {
    for (let rank = 0; rank < list.length; rank += 1) {
      const id = list[rank];
      scores.set(id, (scores.get(id) ?? 0) + 1 / (k + rank + 1));
    }
  }

  return [...scores.entries()]
    .sort((a, b) => (b[1] !== a[1] ? b[1] - a[1] : a[0].localeCompare(b[0])))
    .map(([id]) => id);
}

/**
 * Call the private AI worker /embed endpoint.
 */
export function createHttpEmbedder(aiServiceUrl, timeoutMs = 3000) {
  const embedder = async (texts) => {
    const res = await fetch(`${aiServiceUrl}/embed`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ texts }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      throw new Error(`AI embed failed with ${res.status}`);
    }
    return res.json();
  };
  embedder.cacheKey = aiServiceUrl;
  return embedder;
}

/**
 * Retrieve eligible dishes using Qdrant dense + BM25 hybrid search with RRF,
 * revalidating every candidate against MongoDB and falling back cleanly to degraded mode.
 */
export async function hybridSearch({
  user,
  filters,
  limit = 25,
  settings,
  qdrantClient = null,
  aiEmbedFn = null,
}) {
  // Always compute the authoritative eligible pool from MongoDB first.
  const resolvedAllergens = aiEmbedFn
    ? await resolveAllergens([...user.allergens, ...(filters.allergens ?? [])], {
        embedFn: aiEmbedFn,
      })
    : filters.allergens;
  const structuredFilters = {
    ...filters,
    ...(resolvedAllergens !== undefined ? { allergens: resolvedAllergens } : {}),
  };
  const exactPool = await search(user, { ...structuredFilters, q: undefined }, "dishes", settings.operations.eta);
  const eligibleById = new Map(exactPool.dishes.map((dish) => [dish.id, dish]));

  if (!filters.q) {
    return {
      dishes: exactPool.dishes.slice(0, limit),
      retrieval_mode: "structured",
      revision: exactPool.revision,
    };
  }

  const lexicalMatch = await search(user, structuredFilters, "dishes", settings.operations.eta);

  if (!qdrantClient || !aiEmbedFn) {
    return {
      dishes: lexicalMatch.dishes.slice(0, limit),
      retrieval_mode: "degraded",
      revision: lexicalMatch.revision,
    };
  }

  try {
    const embedded = await aiEmbedFn([filters.q]);
    const collection = settings.QDRANT_COLLECTION_NAME;
    const filter = {
      must: [
        { key: "revision", match: { value: exactPool.revision } },
        { key: "city", match: { value: user.address.city } },
      ],
    };

    const [denseRes, sparseRes] = await Promise.all([
      qdrantClient.query(collection, {
        query: embedded.dense[0],
        using: "dense",
        filter,
        limit: limit * 2,
        with_payload: ["dish_id"],
      }),
      qdrantClient.query(collection, {
        query: embedded.sparse[0],
        using: "bm25",
        filter,
        limit: limit * 2,
        with_payload: ["dish_id"],
      }),
    ]);

    const denseIds = (denseRes.points ?? []).map((p) => p.payload?.dish_id).filter(Boolean);
    const sparseIds = (sparseRes.points ?? []).map((p) => p.payload?.dish_id).filter(Boolean);
    const fusedIds = reciprocalRankFusion([denseIds, sparseIds]);

    const revalidated = [];
    const seen = new Set();
    for (const id of fusedIds) {
      const dish = eligibleById.get(id);
      if (dish && !seen.has(id)) {
        seen.add(id);
        revalidated.push(dish);
      }
    }

    for (const dish of lexicalMatch.dishes) {
      if (!seen.has(dish.id)) {
        seen.add(dish.id);
        revalidated.push(dish);
      }
    }

    return {
      dishes: revalidated.slice(0, limit),
      retrieval_mode: "hybrid",
      revision: exactPool.revision,
    };
  } catch {
    return {
      dishes: lexicalMatch.dishes.slice(0, limit),
      retrieval_mode: "degraded",
      revision: lexicalMatch.revision,
    };
  }
}
