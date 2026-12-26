import { resolveAllergens } from "../commerce/allergens.js";
import { intersectDiet } from "../commerce/pricing.js";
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

function normalizeForSimilarity(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenize(text) {
  return normalizeForSimilarity(text)
    .split(" ")
    .filter((token) => token.length > 1);
}

function charBigrams(text) {
  const compact = normalizeForSimilarity(text).replace(/\s+/g, "");
  const grams = new Set();
  for (let i = 0; i < compact.length - 1; i += 1) {
    grams.add(compact.slice(i, i + 2));
  }
  return grams;
}

function diceSimilarity(a, b) {
  const gramsA = charBigrams(a);
  const gramsB = charBigrams(b);
  if (!gramsA.size || !gramsB.size) return 0;
  let overlap = 0;
  for (const g of gramsA) {
    if (gramsB.has(g)) overlap += 1;
  }
  return (2 * overlap) / (gramsA.size + gramsB.size);
}

/**
 * Compute lexical + character similarity in [0, 1] between a free-text query and a dish.
 */
export function dishTextSimilarity(query, dish) {
  const normQuery = normalizeForSimilarity(query);
  if (!normQuery) return 0;

  // Support multi-option queries like "dal khichdi, pav bhaji" or "dal khichdi or pav bhaji".
  const parts = String(query)
    .split(/\s*(?:,|\/|\bor\b)\s*/i)
    .map((p) => normalizeForSimilarity(p))
    .filter((p) => p.length > 1);
  if (parts.length > 1) {
    return Math.max(...parts.map((part) => singleQueryDishSimilarity(part, dish)));
  }

  return singleQueryDishSimilarity(normQuery, dish);
}

function singleQueryDishSimilarity(normQuery, dish) {
  const dishName = normalizeForSimilarity(dish.name);
  const cuisine = normalizeForSimilarity(dish.cuisine);
  const restaurant = normalizeForSimilarity(dish.restaurantName);
  const fullText = `${dishName} ${cuisine} ${restaurant}`.trim();

  if (dishName === normQuery) return 1;
  if (dishName.includes(normQuery)) return 0.92;
  if (fullText.includes(normQuery)) return 0.8;

  const queryTokens = tokenize(normQuery);
  const candidateTokens = tokenize(fullText);
  let tokenScore = 0;
  if (queryTokens.length && candidateTokens.length) {
    let matched = 0;
    for (const qt of queryTokens) {
      if (candidateTokens.some((ct) => ct === qt || ct.startsWith(qt) || qt.startsWith(ct))) {
        matched += 1;
      }
    }
    tokenScore = matched / queryTokens.length;
  }

  const nameDice = diceSimilarity(normQuery, dishName);
  const cuisineDice = cuisine ? diceSimilarity(normQuery, cuisine) * 0.85 : 0;
  return Math.min(1, Math.max(tokenScore * 0.9, nameDice, cuisineDice));
}

/**
 * Compute normalized combined dish + restaurant rating score in [0, 1].
 */
export function dishRatingScore(dish) {
  const dishRating = Number.isFinite(dish.rating) ? dish.rating : null;
  const restRating = Number.isFinite(dish.restaurantRating) ? dish.restaurantRating : null;
  const effectiveDish = dishRating ?? restRating ?? 3.5;
  const effectiveRest = restRating ?? dishRating ?? 3.5;
  return Math.min(1, Math.max(0, (0.6 * effectiveDish + 0.4 * effectiveRest) / 5));
}

/**
 * Rank dishes by query similarity (dense + lexical) and dish/restaurant ratings.
 */
export function rankDishesBySimilarityAndRating(
  dishes,
  query = "",
  { denseScoreById = null, targetPrice = null } = {}
) {
  const hasQuery = Boolean(normalizeForSimilarity(query));
  return [...dishes]
    .map((dish) => {
      const rating = dishRatingScore(dish);
      const dense = Math.max(0, Math.min(1, denseScoreById?.get(dish.id) ?? 0));
      const lexical = hasQuery ? dishTextSimilarity(query, dish) : 0;
      const sim = Math.max(dense, lexical);
      const priceBonus =
        targetPrice && Number.isFinite(dish.price)
          ? 0.05 / (1 + Math.abs(dish.price - targetPrice) / Math.max(targetPrice, 100))
          : 0;
      const score = hasQuery ? 0.65 * sim + 0.35 * rating + priceBonus : rating + priceBonus;
      return { dish, score };
    })
    .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.dish.id.localeCompare(b.dish.id)))
    .map((entry) => entry.dish);
}

function listRelaxedFilters(filters) {
  const relaxed = [];
  if (filters.cuisine) relaxed.push("cuisine");
  if (filters.maxPrice !== undefined || filters.maxTotal !== undefined || filters.limits?.length) {
    relaxed.push("price");
  }
  if (filters.minRating !== undefined) relaxed.push("rating");
  if (filters.maxEta !== undefined) relaxed.push("eta");
  if (filters.minSpice !== undefined || filters.maxSpice !== undefined) relaxed.push("spice");
  return relaxed;
}

function requestedTargetPrice(filters) {
  if (typeof filters.maxPrice === "number") return filters.maxPrice;
  if (typeof filters.maxTotal === "number") return filters.maxTotal;
  const limit = filters.limits?.find((l) => typeof l.amountPaise === "number");
  return limit ? limit.amountPaise / 100 : null;
}

function buildQdrantFilter(revision, city, effectiveDiet) {
  const must = [
    { key: "revision", match: { value: revision } },
    { key: "city", match: { value: city } },
  ];
  if (effectiveDiet === "jain") {
    must.push({ key: "jain_friendly", match: { value: true } });
  } else if (effectiveDiet === "veg") {
    must.push({ key: "veg_type", match: { value: "veg" } });
  }
  return { must };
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
 * revalidating every candidate against MongoDB and falling back cleanly to
 * constraint-safe similarity + rating suggestions whenever exact matches are empty.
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
  const effectiveDiet = intersectDiet(user.diet, structuredFilters.diet);
  const exactPool = await search(
    user,
    { ...structuredFilters, q: undefined },
    "dishes",
    settings.operations.eta
  );
  const eligibleById = new Map(exactPool.dishes.map((dish) => [dish.id, dish]));

  async function buildRelaxedFallback(queryText, retrievalMode, denseScoreById = null) {
    // Strictly preserve safety & dietary constraints (diet, allergens, open, city, profile budget).
    const baseSafeFilters = {
      diet: structuredFilters.diet,
      allergens: structuredFilters.allergens,
    };
    const priceOnlyFilters = {
      ...baseSafeFilters,
      ...(structuredFilters.maxPrice !== undefined ? { maxPrice: structuredFilters.maxPrice } : {}),
      ...(structuredFilters.maxTotal !== undefined ? { maxTotal: structuredFilters.maxTotal } : {}),
      ...(structuredFilters.limits?.length ? { limits: structuredFilters.limits } : {}),
    };
    const hasPriceConstraint =
      structuredFilters.maxPrice !== undefined ||
      structuredFilters.maxTotal !== undefined ||
      Boolean(structuredFilters.limits?.length);

    let safePool = null;
    let relaxed = [];

    // Tier 1: Keep requested cuisine (if any) and relax price/rating/ETA/spice.
    if (structuredFilters.cuisine) {
      const cuisinePool = await search(
        user,
        { ...baseSafeFilters, cuisine: structuredFilters.cuisine },
        "dishes",
        settings.operations.eta
      );
      if (cuisinePool.dishes.length) {
        safePool = cuisinePool;
        relaxed = listRelaxedFilters(structuredFilters).filter((f) => f !== "cuisine");
      }
    }

    // Tier 2: Keep price constraint (if any) and relax cuisine/rating/ETA/spice.
    if ((!safePool || !safePool.dishes.length) && hasPriceConstraint) {
      const budgetPool = await search(user, priceOnlyFilters, "dishes", settings.operations.eta);
      if (budgetPool.dishes.length) {
        safePool = budgetPool;
        relaxed = listRelaxedFilters(structuredFilters).filter((f) => f !== "price");
      }
    }

    // Tier 3: Relax all soft filters (keep only diet, allergens, open, city, profile budget).
    if (!safePool || !safePool.dishes.length) {
      safePool = await search(user, baseSafeFilters, "dishes", settings.operations.eta);
      relaxed = listRelaxedFilters(structuredFilters);
    }

    const ranked = rankDishesBySimilarityAndRating(safePool.dishes, queryText, {
      denseScoreById,
      targetPrice: requestedTargetPrice(structuredFilters),
    });
    return {
      dishes: ranked.slice(0, limit),
      retrieval_mode: retrievalMode,
      revision: safePool.revision,
      suggestion_mode: ranked.length ? "relaxed_filters" : "empty",
      relaxed_filters: relaxed,
    };
  }

  if (!filters.q) {
    if (exactPool.dishes.length) {
      const ranked = rankDishesBySimilarityAndRating(exactPool.dishes);
      return {
        dishes: ranked.slice(0, limit),
        retrieval_mode: "structured",
        revision: exactPool.revision,
        suggestion_mode: "direct",
        relaxed_filters: [],
      };
    }
    return buildRelaxedFallback("", "structured");
  }

  const lexicalMatch = await search(user, structuredFilters, "dishes", settings.operations.eta);

  if (!qdrantClient || !aiEmbedFn) {
    if (lexicalMatch.dishes.length) {
      const ranked = rankDishesBySimilarityAndRating(lexicalMatch.dishes, filters.q);
      return {
        dishes: ranked.slice(0, limit),
        retrieval_mode: "degraded",
        revision: lexicalMatch.revision,
        suggestion_mode: "direct",
        relaxed_filters: [],
      };
    }
    if (exactPool.dishes.length) {
      const ranked = rankDishesBySimilarityAndRating(exactPool.dishes, filters.q);
      return {
        dishes: ranked.slice(0, limit),
        retrieval_mode: "degraded",
        revision: exactPool.revision,
        suggestion_mode: "similar_within_filters",
        relaxed_filters: [],
      };
    }
    return buildRelaxedFallback(filters.q, "degraded");
  }

  try {
    const embedded = await aiEmbedFn([filters.q]);
    const collection = settings.QDRANT_COLLECTION_NAME;
    const filter = buildQdrantFilter(exactPool.revision, user.address.city, effectiveDiet);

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

    const densePoints = denseRes.points ?? [];
    const denseScoreById = new Map(
      densePoints
        .filter((p) => p.payload?.dish_id)
        .map((p) => [p.payload.dish_id, Number.isFinite(p.score) ? p.score : 0.5])
    );
    const denseIds = densePoints.map((p) => p.payload?.dish_id).filter(Boolean);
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

    if (revalidated.length) {
      const suggestionMode = lexicalMatch.dishes.length ? "direct" : "similar_within_filters";
      const finalDishes =
        suggestionMode === "similar_within_filters"
          ? rankDishesBySimilarityAndRating(revalidated, filters.q, { denseScoreById })
          : revalidated;
      return {
        dishes: finalDishes.slice(0, limit),
        retrieval_mode: "hybrid",
        revision: exactPool.revision,
        suggestion_mode: suggestionMode,
        relaxed_filters: [],
      };
    }

    if (exactPool.dishes.length) {
      const ranked = rankDishesBySimilarityAndRating(exactPool.dishes, filters.q, {
        denseScoreById,
      });
      return {
        dishes: ranked.slice(0, limit),
        retrieval_mode: "hybrid",
        revision: exactPool.revision,
        suggestion_mode: "similar_within_filters",
        relaxed_filters: [],
      };
    }

    return buildRelaxedFallback(filters.q, "hybrid", denseScoreById);
  } catch {
    if (lexicalMatch.dishes.length) {
      const ranked = rankDishesBySimilarityAndRating(lexicalMatch.dishes, filters.q);
      return {
        dishes: ranked.slice(0, limit),
        retrieval_mode: "degraded",
        revision: lexicalMatch.revision,
        suggestion_mode: "direct",
        relaxed_filters: [],
      };
    }
    if (exactPool.dishes.length) {
      const ranked = rankDishesBySimilarityAndRating(exactPool.dishes, filters.q);
      return {
        dishes: ranked.slice(0, limit),
        retrieval_mode: "degraded",
        revision: exactPool.revision,
        suggestion_mode: "similar_within_filters",
        relaxed_filters: [],
      };
    }
    return buildRelaxedFallback(filters.q, "degraded");
  }
}
