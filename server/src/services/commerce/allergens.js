/**
 * Allergen normalization, fuzzy string similarity, and semantic embedding similarity resolution.
 */

const CANONICAL_GROUPS = [
  {
    canonical: "peanut",
    aliases: [
      "peanut",
      "peanuts",
      "groundnut",
      "groundnuts",
      "moongphali",
      "mungfali",
      "singdana",
      "peanut butter",
    ],
    prototype: "peanut allergy, peanuts, groundnut, moongphali, peanut butter, legume nut",
  },
  {
    canonical: "tree nut",
    aliases: [
      "tree nut",
      "tree nuts",
      "treenut",
      "treenuts",
      "almond",
      "almonds",
      "badam",
      "cashew",
      "cashews",
      "kaju",
      "walnut",
      "walnuts",
      "akhrot",
      "pistachio",
      "pistachios",
      "pista",
      "hazelnut",
      "hazelnuts",
      "pecan",
      "pecans",
      "macadamia",
      "brazil nut",
      "brazil nuts",
      "pine nut",
      "pine nuts",
      "chilgoza",
      "chestnut",
      "chestnuts",
    ],
    prototype:
      "tree nut allergy, tree nuts, almond, cashew, walnut, pistachio, hazelnut, pecan, macadamia, pine nut, chestnut",
  },
  {
    canonical: "dairy",
    aliases: [
      "dairy",
      "milk",
      "paneer",
      "butter",
      "ghee",
      "cheese",
      "yogurt",
      "yoghurt",
      "curd",
      "dahi",
      "cream",
      "malai",
      "rasmalai",
      "lactose",
      "whey",
      "casein",
      "buttermilk",
      "chaas",
      "lassi",
      "khoa",
      "khoya",
      "mawa",
    ],
    prototype:
      "dairy allergy, lactose intolerance, milk, paneer, butter, ghee, cheese, yogurt, curd, cream, whey, casein",
  },
  {
    canonical: "gluten",
    aliases: [
      "gluten",
      "wheat",
      "rava",
      "semolina",
      "suji",
      "sooji",
      "maida",
      "atta",
      "barley",
      "rye",
      "celiac",
      "coeliac",
    ],
    prototype: "gluten allergy, celiac disease, wheat, barley, rye, semolina, rava, maida, atta",
  },
  {
    canonical: "egg",
    aliases: ["egg", "eggs", "anda", "omelette", "omelet", "mayonnaise", "mayo"],
    prototype: "egg allergy, eggs, omelette, mayonnaise, egg white, egg yolk",
  },
  {
    canonical: "soy",
    aliases: ["soy", "soya", "soybean", "soybeans", "soya bean", "tofu", "edamame", "tempeh", "miso"],
    prototype: "soy allergy, soya, soybean, tofu, edamame, soy sauce, tempeh, miso",
  },
  {
    canonical: "shellfish",
    aliases: [
      "shellfish",
      "prawn",
      "prawns",
      "jhinga",
      "shrimp",
      "shrimps",
      "crab",
      "crabs",
      "lobster",
      "lobsters",
      "crustacean",
      "crustaceans",
      "mollusk",
      "mollusks",
      "mussel",
      "mussels",
      "clam",
      "clams",
      "oyster",
      "oysters",
      "scallop",
      "scallops",
      "squid",
      "calamari",
    ],
    prototype:
      "shellfish allergy, prawn, shrimp, crab, lobster, crustacean, mollusk, mussel, clam, oyster, squid",
  },
  {
    canonical: "fish",
    aliases: [
      "fish",
      "machli",
      "salmon",
      "tuna",
      "pomfret",
      "rohu",
      "surmai",
      "sardine",
      "mackerel",
      "anchovy",
    ],
    prototype: "fish allergy, finfish, salmon, tuna, mackerel, sardine, cod, anchovy",
  },
];

const BROAD_GROUPS = new Map([
  ["nut", ["peanut", "tree nut"]],
  ["nuts", ["peanut", "tree nut"]],
  ["seafood", ["fish", "shellfish"]],
]);

const ALLERGEN_ALIASES = new Map();
for (const group of CANONICAL_GROUPS) {
  for (const label of group.aliases) {
    ALLERGEN_ALIASES.set(label, group.canonical);
  }
}

const KNOWN_TERMS = [...ALLERGEN_ALIASES.keys(), ...BROAD_GROUPS.keys()];

const PREFIX_RE =
  /^(?:i am|i'm|im|i have|have|with|strictly|severely|severe|mild|allergic to|allergy to|intolerant to|sensitive to|no|without|avoid|exclude|free of|free from)\s+/g;
const SUFFIX_RE =
  /\s+(?:allergy|allergies|allergic|intolerance|intolerant|sensitivity|sensitive|free|please|only|products|product|items|dishes|food|foods)$/g;
const STOP_WORDS = new Set([
  "i",
  "am",
  "have",
  "a",
  "an",
  "the",
  "to",
  "of",
  "from",
  "with",
  "no",
  "not",
  "without",
  "avoid",
  "exclude",
  "allergy",
  "allergies",
  "allergic",
  "intolerance",
  "intolerant",
  "sensitivity",
  "sensitive",
  "free",
  "severe",
  "mild",
  "please",
  "food",
  "foods",
  "dish",
  "dishes",
  "item",
  "items",
  "product",
  "products",
  "based",
  "containing",
  "contains",
]);

/**
 * Normalize a single allergen label or dish token.
 * @param {string} value
 * @returns {string}
 */
export function normalizeLabel(value) {
  let text = String(value ?? "")
    .toLowerCase()
    .trim()
    .replace(/[_-]+/g, " ")
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

  let prev;
  do {
    prev = text;
    text = text.replace(PREFIX_RE, "").replace(SUFFIX_RE, "").trim();
  } while (text !== prev);

  return text;
}

/**
 * Exact alias expansion used for catalogue dish allergens and dish-name tokens.
 * @param {string} value
 * @returns {string[]}
 */
export function expandAllergen(value) {
  const key = normalizeLabel(value);
  if (!key) {
    return [];
  }
  if (BROAD_GROUPS.has(key)) {
    return BROAD_GROUPS.get(key);
  }
  return [ALLERGEN_ALIASES.get(key) ?? key];
}

function levenshtein(a, b) {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  let prev = new Array(n + 1);
  let curr = new Array(n + 1);
  for (let j = 0; j <= n; j += 1) prev[j] = j;

  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j += 1) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      let val = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      // Damerau transposition
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, prev[j - 2] + 1);
      }
      curr[j] = val;
    }
    [prev, curr] = [curr, prev];
  }
  return prev[n];
}

function bigramDice(a, b) {
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;
  const counts = new Map();
  for (let i = 0; i < a.length - 1; i += 1) {
    const bg = a.slice(i, i + 2);
    counts.set(bg, (counts.get(bg) ?? 0) + 1);
  }
  let overlap = 0;
  for (let i = 0; i < b.length - 1; i += 1) {
    const bg = b.slice(i, i + 2);
    const c = counts.get(bg) ?? 0;
    if (c > 0) {
      overlap += 1;
      counts.set(bg, c - 1);
    }
  }
  return (2 * overlap) / (a.length - 1 + (b.length - 1));
}

function lookupExact(term) {
  if (BROAD_GROUPS.has(term)) {
    return BROAD_GROUPS.get(term);
  }
  if (ALLERGEN_ALIASES.has(term)) {
    return [ALLERGEN_ALIASES.get(term)];
  }
  return null;
}

function fuzzyMatchTerm(candidate) {
  if (candidate.length < 4) {
    return null;
  }

  let bestTerms = null;
  let bestScore = 0;

  for (const term of KNOWN_TERMS) {
    if (term.length < 4) continue;
    if (Math.abs(candidate.length - term.length) > 2) continue;

    const dist = levenshtein(candidate, term);
    const maxLen = Math.max(candidate.length, term.length);
    const maxAllowedDist = maxLen >= 7 ? 2 : 1;
    if (dist > maxAllowedDist) continue;

    const levSim = 1 - dist / maxLen;
    const dice = bigramDice(candidate, term);
    const score = 0.65 * levSim + 0.35 * dice;

    if (levSim >= 0.75 && dice >= 0.5 && score > bestScore) {
      bestScore = score;
      bestTerms = lookupExact(term);
    }
  }

  return bestTerms;
}

/**
 * Resolve a single free-text user allergen input synchronously using
 * phrase splitting, alias/n-gram lookup, and fuzzy string similarity.
 * @param {string} raw
 * @returns {{ resolved: string[], matchedKnown: boolean, normalized: string }}
 */
export function resolveAllergenLocally(raw) {
  const segments = String(raw ?? "")
    .split(/[,;/&+]|\band\b|\bor\b/i)
    .map((part) => normalizeLabel(part))
    .filter(Boolean);

  if (!segments.length) {
    return { resolved: [], matchedKnown: false, normalized: "" };
  }

  const matched = new Set();
  let matchedKnown = false;

  for (const seg of segments) {
    // 1. Exact phrase match
    const exact = lookupExact(seg);
    if (exact) {
      exact.forEach((c) => matched.add(c));
      matchedKnown = true;
      continue;
    }

    // 2. N-gram (bigram + unigram) exact alias scan inside longer free-text phrases
    const tokens = seg.split(" ").filter((t) => t && !STOP_WORDS.has(t));
    let segMatched = false;
    const consumed = new Set();

    for (let i = 0; i < tokens.length - 1; i += 1) {
      const bigram = `${tokens[i]} ${tokens[i + 1]}`;
      const hit = lookupExact(bigram);
      if (hit) {
        hit.forEach((c) => matched.add(c));
        consumed.add(i);
        consumed.add(i + 1);
        segMatched = true;
        matchedKnown = true;
      }
    }

    for (let i = 0; i < tokens.length; i += 1) {
      if (consumed.has(i)) continue;
      const hit = lookupExact(tokens[i]);
      if (hit) {
        hit.forEach((c) => matched.add(c));
        consumed.add(i);
        segMatched = true;
        matchedKnown = true;
      }
    }

    if (segMatched) {
      continue;
    }

    // 3. Fuzzy string similarity on the whole cleaned segment, bigrams, and unigrams
    const fuzzyWhole = fuzzyMatchTerm(seg);
    if (fuzzyWhole) {
      fuzzyWhole.forEach((c) => matched.add(c));
      matchedKnown = true;
      continue;
    }

    for (let i = 0; i < tokens.length - 1; i += 1) {
      const fuzzyBi = fuzzyMatchTerm(`${tokens[i]} ${tokens[i + 1]}`);
      if (fuzzyBi) {
        fuzzyBi.forEach((c) => matched.add(c));
        segMatched = true;
        matchedKnown = true;
      }
    }

    if (!segMatched) {
      for (const tok of tokens) {
        const fuzzyUni = fuzzyMatchTerm(tok);
        if (fuzzyUni) {
          fuzzyUni.forEach((c) => matched.add(c));
          segMatched = true;
          matchedKnown = true;
        }
      }
    }

    // Preserve the cleaned segment so custom dish-name exclusions (e.g. "mushroom") still apply.
    if (!segMatched) {
      matched.add(seg);
    }
  }

  return {
    resolved: [...matched],
    matchedKnown,
    normalized: segments.join(", "),
  };
}

/**
 * Synchronous expansion for user/session allergen constraints (exact + phrase + fuzzy similarity).
 * @param {string} value
 * @returns {string[]}
 */
export function expandUserAllergen(value) {
  return resolveAllergenLocally(value).resolved;
}

function cosineSimilarity(a, b) {
  if (!a || !b || a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

const prototypeCache = new WeakMap();
const prototypeByKeyCache = new Map();
const semanticCache = new Map();
const MAX_SEMANTIC_CACHE = 500;
const SEMANTIC_THRESHOLD = 0.62;
const SEMANTIC_MULTI_MARGIN = 0.05;

async function getPrototypeVectors(embedFn) {
  const key = typeof embedFn?.cacheKey === "string" ? embedFn.cacheKey : null;
  let cached = key ? prototypeByKeyCache.get(key) : prototypeCache.get(embedFn);
  if (!cached) {
    const texts = CANONICAL_GROUPS.map((g) => g.prototype);
    const embedded = await embedFn(texts);
    cached = CANONICAL_GROUPS.map((g, idx) => ({
      canonical: g.canonical,
      vector: embedded.dense[idx],
    }));
    if (key) {
      prototypeByKeyCache.set(key, cached);
    } else {
      prototypeCache.set(embedFn, cached);
    }
  }
  return cached;
}

/**
 * Resolve arbitrary free-text allergen inputs using local lexical/fuzzy matching first,
 * and semantic dense-embedding cosine similarity via `embedFn` for any unresolved terms.
 * @param {string[]} inputs
 * @param {{ embedFn?: ((texts: string[]) => Promise<{ dense: number[][] }>) | null }} [options]
 * @returns {Promise<string[]>}
 */
export async function resolveAllergens(inputs, { embedFn = null } = {}) {
  if (!inputs?.length) {
    return [];
  }

  const resolved = new Set();
  const unresolved = [];

  for (const raw of inputs) {
    const local = resolveAllergenLocally(raw);
    for (const label of local.resolved) {
      resolved.add(label);
    }
    if (!local.matchedKnown && local.normalized) {
      if (semanticCache.has(local.normalized)) {
        for (const label of semanticCache.get(local.normalized)) {
          resolved.add(label);
        }
      } else {
        unresolved.push(local.normalized);
      }
    }
  }

  if (unresolved.length && embedFn) {
    try {
      const [prototypes, queryEmbedded] = await Promise.all([
        getPrototypeVectors(embedFn),
        embedFn(unresolved),
      ]);

      for (let i = 0; i < unresolved.length; i += 1) {
        const vec = queryEmbedded.dense?.[i];
        if (!vec) continue;

        const scored = prototypes
          .map((proto) => ({
            canonical: proto.canonical,
            score: cosineSimilarity(vec, proto.vector),
          }))
          .filter((item) => item.score >= SEMANTIC_THRESHOLD)
          .sort((a, b) => b.score - a.score);

        const matches = [];
        if (scored.length) {
          const top = scored[0].score;
          for (const item of scored) {
            if (top - item.score <= SEMANTIC_MULTI_MARGIN) {
              matches.push(item.canonical);
              resolved.add(item.canonical);
            }
          }
        }

        if (semanticCache.size >= MAX_SEMANTIC_CACHE) {
          const firstKey = semanticCache.keys().next().value;
          semanticCache.delete(firstKey);
        }
        semanticCache.set(unresolved[i], matches);
      }
    } catch {
      // Fail open to local lexical/fuzzy resolution when the embedding service is unavailable.
    }
  }

  return [...resolved].sort();
}
