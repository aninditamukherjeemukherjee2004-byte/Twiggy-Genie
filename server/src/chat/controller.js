import { answerFromOrders, memoryIntent } from "./memory.js";
import { Client } from "@modelcontextprotocol/sdk/client";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { randomUUID } from "node:crypto";
import { catalogueCollections } from "../db/indexes.js";
import { createMcpServer } from "../mcp/tools.js";
import { activeCatalogue } from "../services/catalogue/publish.js";
import { viewCart } from "../services/commerce/draft.js";
import { listOrders } from "../services/commerce/lifecycle.js";
import {
  deterministicEvidenceSummary,
  validateGeneratedSummary,
} from "../services/search/evidence.js";
import { localize } from "./language.js";
import { findNamedAdd, parseNamedAdd, resolveAddCandidates } from "./named-add.js";

async function createGenieMcpClient({ user, requestId, settings }) {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const mcpServer = createMcpServer({ user, channel: "genie", requestId, settings });
  const mcpClient = new Client({ name: "genie-controller", version: "1.0.0" });
  await mcpServer.connect(serverTransport);
  await mcpClient.connect(clientTransport);
  return {
    mcpClient,
    async close() {
      await clientTransport.close();
      await mcpServer.close();
    },
  };
}

function fallbackInterpret(userText, language) {
  const text = userText.trim();
  const lower = text.toLowerCase();

  if (/^(?:view\s*cart|cart (?:dikhao|दिखाओ))$/i.test(text)) {
    return { action: "view_cart", evidence_spans: [], unresolved_terms: [] };
  }
  if (/^(?:preview(?:\s+order)?|order preview (?:dikhao|दिखाओ))$/i.test(text)) {
    return { action: "preview", evidence_spans: [], unresolved_terms: [] };
  }
  if (/^clear(\s+cart)?$/i.test(text)) {
    return { action: "clear", evidence_spans: [], unresolved_terms: [] };
  }
  const addMatch = /^add\s+([A-Za-z0-9_-]+)(?:\s+x?(\d+))?$/i.exec(text);
  if (addMatch) {
    return {
      action: "add",
      target_reference: addMatch[1],
      quantity: addMatch[2] ? Number(addMatch[2]) : 1,
      evidence_spans: [{ field: "target_reference", text: addMatch[1] }],
      unresolved_terms: [],
    };
  }
  const trackMatch =
    /^(?:track(?:\s+(?:my\s+)?order)?|where\s+is\s+my\s+order)(?:\s+#?([A-Za-z0-9_-]+))?$/i.exec(
      text
    );
  if (trackMatch) {
    const ref = trackMatch[1];
    return {
      action: "track",
      ...(ref ? { target_reference: ref } : {}),
      evidence_spans: ref ? [{ field: "target_reference", text: ref }] : [],
      unresolved_terms: [],
    };
  }
  const cancelMatch = /^cancel(?:\s+(?:my\s+)?order)?(?:\s+#?([A-Za-z0-9_-]+))?$/i.exec(text);
  if (cancelMatch) {
    const ref = cancelMatch[1];
    return {
      action: "cancel",
      ...(ref ? { target_reference: ref } : {}),
      evidence_spans: ref ? [{ field: "target_reference", text: ref }] : [],
      unresolved_terms: [],
    };
  }
  const removeMatch = /^remove\s+(.+?)(?:\s+from\s+(?:the\s+)?cart)?$/i.exec(text);
  if (removeMatch) {
    const ref = removeMatch[1].trim();
    return {
      action: "remove",
      target_reference: ref,
      evidence_spans: [{ field: "target_reference", text: ref }],
      unresolved_terms: [],
    };
  }
  const menuMatch = /^menu\s+(.+)$/i.exec(text);
  if (menuMatch) {
    const ref = menuMatch[1].trim();
    return {
      action: "menu",
      target_reference: ref,
      evidence_spans: [{ field: "target_reference", text: ref }],
      unresolved_terms: [],
    };
  }
  if (/^(yes|ok|confirm|place|haan|हां|हाँ)$/i.test(lower)) {
    return {
      action: "clarify",
      evidence_spans: [],
      unresolved_terms: [text],
    };
  }

  if (
    language === "hinglish" &&
    /\p{Script=Devanagari}|\d|\b(?:bina|nahi|allergy|without|under|budget|add|hatao|kam|zyada|do|teen|chaar|sau|rupaye)\b/i.test(
      text
    )
  ) {
    return { action: "clarify", evidence_spans: [], unresolved_terms: [text] };
  }
  const query =
    language === "hinglish"
      ? text
          .replace(/\b(?:mujhe|dikhao|chahiye|chahie|chaiye|batao|please)\b/gi, "")
          .replace(/\s+/g, " ")
          .trim()
      : text;
  if (language === "hinglish") return { action: "search", positive_query: query || text };
  // Offline discovery only. Never infer a write from an approximate phrase.
  const allergens = [];
  const eta = text.match(ETA_TERM_RE);
  let terms = query.replace(ETA_TERM_RE, " ");
  const price = terms.match(PRICE_TERM_RE);
  const diet = terms.match(/\b(non[- ]?veg(?:etarian)?|veg(?:etarian)?|jain|eggetarian)\b/i);
  const spicy = /\bspicy\b/i.test(text) && !/\b(?:less|not|non|no|avoid)[ -]+spicy\b/i.test(text);
  terms = terms
    .replace(PRICE_TERM_RE, " ")
    .replace(diet?.[0] ?? "", " ")
    .replace(
      /\b(?:without|no|allergic to|exclude)\s+(tree nuts?|[\w-]+)|\b([\w]+)[ -]free\b/gi,
      (_, a, b) => {
        allergens.push(a || b);
        return " ";
      }
    )
    .replace(
      /\b(?:i|am|me|want|like|please|show|find|get|order|a|an|the|that|arrives?|in|something|anything|nice|food|lunch|dinner|breakfast|light|spicy|for (?:two|three|four))\b/gi,
      " "
    )
    .replace(/[,!.?]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!terms && !diet && !price && !eta && !allergens.length && !spicy) {
    const vagueFoodRequest =
      /\b(?:order|eat|hungry|crav(?:e|ing)|dinner|lunch|breakfast|brunch|snack|snacks|supper|meal|food|dish|dishes|surprise|suggest|recommend|something|anything|khana|khaana|khilao|bhook|bhookh)\b/i.test(
        text
      );
    return vagueFoodRequest ? { action: "search" } : { action: "clarify" };
  }
  return {
    action: "search",
    positive_query: terms || undefined,
    dietary_additions: diet
      ? [
          diet[0]
            .toLowerCase()
            .replace(/[- ]|etarian$/g, "")
            .replace(/^egg$/, "eggetarian"),
        ]
      : [],
    allergen_mentions: allergens,
    ...(spicy ? { min_spice: 3 } : {}),
    ...(eta ? { max_eta: Number(eta[1]) } : {}),
    limits: price
      ? [{ scope: "order", comparison: price[1] ? "lt" : "lte", amount: Number(price[3]) }]
      : [],
  };
}

async function interpretTurn(userText, context, settings, language) {
  const text = userText.trim();
  if (/^(?:preview(?: order)?|view cart|yes|confirm|haan|हाँ)$/i.test(text)) {
    return fallbackInterpret(text, language);
  }
  const edit =
    /^(?:make|change|set)\s+(?:it|that|the quantity)\s+(?:to\s+)?(\d+|one|two|three|four|five|six|seven|eight|nine|ten)[.!]?$/i.exec(
      text
    );
  if (edit) {
    const words = "zero one two three four five six seven eight nine ten".split(" ");
    const quantity = /^\d+$/.test(edit[1]) ? Number(edit[1]) : words.indexOf(edit[1].toLowerCase());
    return quantity > 0
      ? { action: "update", quantity_operation: "set", quantity }
      : { action: "clarify" };
  }
  const swap =
    /^(?:swap|replace|change)\s+(?:the\s+)?([\w -]+?)\s+(?:for|with|to)\s+(?:(?:something|anything|a dish)\s+)?(less spicy|milder|kam teekha|D\d+)(?:[.!])?$/i.exec(
      text
    );
  if (swap)
    return {
      action: "replace",
      target_reference: /^(it|that)$/i.test(swap[1]) ? "" : swap[1],
      positive_query: swap[2],
    };
  const directAdd = /^add\s+(D\d+)(?:\s+x?(\d+))?(?:\s+to\s+(?:the\s+)?cart)?[.!]?$/iu.exec(
    userText.trim()
  );
  if (directAdd) {
    return {
      action: "add",
      target_reference: directAdd[1].toUpperCase(),
      quantity: Number(directAdd[2] ?? 1),
    };
  }
  if (!settings.AI_SERVICE_URL) {
    return fallbackInterpret(userText, language);
  }
  return workerIntent(userText, context, settings, language);
}

async function workerIntent(userText, context, settings, language) {
  try {
    const res = await fetch(`${settings.AI_SERVICE_URL}/interpret`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user_text: userText, context }),
      signal: AbortSignal.timeout(settings.operations.retry.read.deadline_ms),
    });
    if (!res.ok) {
      return {
        ...fallbackInterpret(userText, language),
        source: "fallback",
        status: res.status,
        retryAfter: Number(res.headers.get("Retry-After")) || undefined,
      };
    }
    const data = await res.json();
    return { ...data.intent, source: "groq" };
  } catch {
    return { ...fallbackInterpret(userText, language), source: "fallback", status: 0 };
  }
}

function catalogueSummary(evidence, language, suggestionContext = null) {
  return deterministicEvidenceSummary(evidence, suggestionContext, language);
}

function formatAllergenLabel(label) {
  return String(label ?? "").replaceAll("_", " ");
}

function allergenExclusionSummary(query, exclusions, evidence, language) {
  const dishLabel = query || exclusions.sample_names?.[0] || "that dish";
  const allergenList = (exclusions.allergens ?? []).map(formatAllergenLabel).join(", ");
  const options = evidence
    .filter((dish) => dish.eligible)
    .slice(0, 3)
    .map((dish) => `${dish.display_name} (₹${dish.price})`)
    .join(", ");

  if (language === "hinglish") {
    const reason = exclusions.unknown_coverage
      ? `इसके allergen details listed नहीं हैं और आपकी ${allergenList} allergy active है (safety first!)`
      : `आपकी ${allergenList} allergy की वजह से मैंने इसे skip किया है (safety first!)`;
    return options
      ? `Aww, ${dishLabel} choice तो सुपर बढ़िया है! लेकिन ${reason}। आपकी safety सबसे ज़रूरी है — इसकी जगह ये filtered options देखिए: ${options}।`
      : `Aww, ${dishLabel} choice तो सुपर बढ़िया है! लेकिन ${reason}। कोई और craving बताइए, मैं matching options ढूँढ दूँगा!`;
  }

  const reason = exclusions.unknown_coverage
    ? `its allergen details aren't listed and you have an active ${allergenList} allergy (safety first!)`
    : `it conflicts with your ${allergenList} allergy (safety first!)`;
  return options
    ? `Aww, great taste in ${dishLabel}! I left it out because ${reason}. Based on menu labels, alternatives include ${options}.`
    : `Aww, great taste in ${dishLabel}! I had to skip it because ${reason}. Tell me another craving and I'll hunt down other options for you!`;
}

async function generateSummary(query, evidence, settings, language, suggestionContext = null) {
  if (!settings.AI_SERVICE_URL) {
    return catalogueSummary(evidence, language, suggestionContext);
  }
  try {
    const res = await fetch(`${settings.AI_SERVICE_URL}/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: query.slice(0, 500),
        evidence: evidence.slice(0, 5),
        language,
        ...(suggestionContext ? { suggestion_context: suggestionContext } : {}),
      }),
      signal: AbortSignal.timeout(settings.operations.retry.read.deadline_ms),
    });
    if (!res.ok) {
      return catalogueSummary(evidence, language, suggestionContext);
    }
    const reply = await res.json();
    return reply.fallback
      ? catalogueSummary(evidence, language, suggestionContext)
      : validateGeneratedSummary(reply, evidence, suggestionContext, language);
  } catch {
    return catalogueSummary(evidence, language, suggestionContext);
  }
}

const RATING_TERM_RE =
  /(?:rating\s*(?:above|over|at\s*least|>=?|>|of)?\s*(\d(?:\.\d+)?)|(\d(?:\.\d+)?)\s*\+?\s*stars?)/i;
const ETA_TERM_RE =
  /(?:eta|delivery|under|within|less\s+than|below|in)?\s*(\d{1,3})\s*(?:min|mins|minutes)\b/i;
const PRICE_TERM_RE =
  /(?:(less\s+than|below|under)|(up\s*to|at\s*most|within|<=?))\s*(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d{1,2})?)/i;

// Preserve explicit user constraints even if the model treats a discovery request as ambiguous.
export function normalizeDiscovery(raw, message, hasCartItems) {
  const intent = { ...raw };
  if (!["search", "browse", "clarify", "add", "menu", "set_constraints"].includes(intent.action))
    return intent;
  const restaurantPref = intent.preference_changes?.find(
    (p) => p.attribute === "restaurant"
  )?.value;
  const venue = message.match(/\bfrom\s+([^,!?]+?)(?:,|$)/i)?.[1]?.trim() || restaurantPref;
  if (venue && (restaurantPref || /\d$/.test(venue))) {
    intent.action = "search";
    intent.restaurant_name = venue;
    if (!/\b(?:without|exclude|avoid|no|bina|allerg\w*)\b/i.test(message)) {
      intent.unresolved_terms = [];
    }
  }

  const explicitPrice = PRICE_TERM_RE.exec(message.replace(ETA_TERM_RE, " "));
  const explicitEta = ETA_TERM_RE.exec(message);
  const spicy =
    /\bspicy\b/i.test(message) && !/\b(?:less|not|non|no|avoid|mildly)[ -]+spicy\b/i.test(message);
  const meal = /\b(?:food|meal|lunch|dinner|breakfast|options|dishes)\b/i.test(message);
  if (
    intent.action === "menu" &&
    ((!intent.target_reference && !intent.positive_query) || (!/\bmenu\b/i.test(message) && meal))
  )
    intent.action = "search";
  if (intent.action === "set_constraints" && !hasCartItems && meal) intent.action = "search";
  if (
    intent.action === "clarify" &&
    !intent.unresolved_terms?.length &&
    (explicitPrice ||
      explicitEta ||
      spicy ||
      meal ||
      intent.limits?.length ||
      intent.allergen_mentions?.length ||
      intent.dietary_additions?.length)
  ) {
    intent.action = "search";
  }
  if (!["add", "search", "browse"].includes(intent.action)) return intent;

  const servings = message.match(
    /^(.+?)\s+for\s+(one|two|three|four|five|six|seven|eight|nine|ten)(?:\s+people)?[.!]?$/i
  );
  if (
    !hasCartItems &&
    servings &&
    !intent.restaurant_name &&
    !/^(?:add|order|remove|swap|set|change)\b/i.test(message) &&
    !/\b(?:under|without|allerg\w*|no|avoid|exclude|bina|below|within|budget|price|rs|inr)\b|₹/i.test(
      message
    )
  ) {
    intent.action = "search";
    intent.positive_query = servings[1].trim();
    intent.quantity = "zero one two three four five six seven eight nine ten"
      .split(" ")
      .indexOf(servings[2].toLowerCase());
    intent.limits = intent.limits?.filter((limit) => limit.amount !== intent.quantity);
  }
  const requestedCount = message.match(/^\s*(?:add|order|get me)\s+(\d+)\s+(?!minutes?\b)/i);
  if (requestedCount) {
    intent.quantity = Number(requestedCount[1]);
    if (!intent.positive_query && !intent.target_reference) {
      intent.action = "search";
      intent.positive_query = message
        .slice(requestedCount[0].length)
        .split(/\s+for\s+/i)[0]
        .trim();
    }
  }
  if (explicitPrice) {
    const amount = Number(explicitPrice[3]);
    const limits = intent.limits ?? [];
    if (!limits.some((limit) => limit.amount === amount)) {
      intent.limits = [
        { amount, comparison: explicitPrice[1] ? "lt" : "lte", scope: "order" },
        ...limits,
      ];
    } else if (explicitPrice[1]) {
      intent.limits = limits.map((limit) =>
        limit.amount === amount ? { ...limit, comparison: "lt" } : limit
      );
    }
  }
  if (explicitEta) intent.max_eta = Number(explicitEta[1]);
  if (spicy) {
    intent.min_spice = 3;
    if (/^(?:something\s+)?spicy(?:\s+food)?$/i.test(intent.positive_query))
      delete intent.positive_query;
  }
  return intent;
}

async function reconcileSupportedFilters(intent, userText) {
  const unresolved = Array.isArray(intent.unresolved_terms) ? intent.unresolved_terms : [];
  const cuisineRequest =
    /^(?:show me |find |get me |i want )?([\p{L} -]+?)\s+(?:food|cuisine|dishes)\b/iu.exec(
      userText.trim()
    );
  if (!unresolved.length && !cuisineRequest) return intent;

  const prefs = Array.isArray(intent.preference_changes) ? [...intent.preference_changes] : [];
  const limits = Array.isArray(intent.limits) ? [...intent.limits] : [];
  const diets = Array.isArray(intent.dietary_additions) ? [...intent.dietary_additions] : [];
  let maxEta = intent.max_eta;

  let cuisines = null;
  async function getCuisines() {
    if (cuisines !== null) return cuisines;
    const head = await activeCatalogue();
    cuisines = head
      ? await catalogueCollections().restaurants.distinct("cuisine", { revision: head.revision })
      : [];
    return cuisines;
  }

  if (
    cuisineRequest &&
    ["search", "browse", "add", "clarify", "set_constraints"].includes(intent.action)
  ) {
    const cuisine = (await getCuisines()).find(
      (c) => c.toLowerCase() === cuisineRequest[1].trim().toLowerCase()
    );
    if (cuisine) {
      prefs.push({ attribute: "cuisine", value: cuisine });
      if (
        !intent.positive_query ||
        intent.positive_query.toLowerCase() === cuisineRequest[0].toLowerCase()
      ) {
        intent = { ...intent, action: "search", positive_query: undefined };
      }
    }
  }
  const remaining = [];
  for (const raw of unresolved) {
    const term = String(raw ?? "").trim();
    if (!term) continue;

    const rMatch = RATING_TERM_RE.exec(term);
    if (rMatch) {
      const val = rMatch[1] || rMatch[2];
      if (!prefs.some((p) => String(p.attribute).toLowerCase() === "min_rating")) {
        prefs.push({ attribute: "min_rating", value: val });
      }
      continue;
    }

    const eMatch = ETA_TERM_RE.exec(term);
    if (eMatch && maxEta === undefined) {
      maxEta = Number(eMatch[1]);
      continue;
    }

    const pMatch = PRICE_TERM_RE.exec(term);
    if (pMatch) {
      const amount = Number(pMatch[3]);
      if (Number.isFinite(amount) && !limits.some((l) => l.amount === amount)) {
        limits.push({ amount, comparison: pMatch[1] ? "lt" : "lte", scope: "unit" });
      }
      continue;
    }

    if (/^(?:veg|vegetarian|pure\s+veg)$/i.test(term)) {
      if (!diets.includes("veg")) diets.push("veg");
      continue;
    }
    if (/^jain$/i.test(term)) {
      if (!diets.includes("jain")) diets.push("jain");
      continue;
    }

    const knownCuisines = await getCuisines();
    const matchedCuisine = knownCuisines.find(
      (c) => c.toLowerCase() === term.toLowerCase() || term.toLowerCase().includes(c.toLowerCase())
    );
    if (matchedCuisine) {
      if (!prefs.some((p) => String(p.attribute).toLowerCase() === "cuisine")) {
        prefs.push({ attribute: "cuisine", value: matchedCuisine });
      }
      continue;
    }

    remaining.push(term);
  }

  const bareConfirm = /^(yes|ok|okay|confirm|place|haan|हां|हाँ|sure|go ahead)$/i.test(
    String(userText ?? "").trim()
  );
  const nextAction =
    intent.action === "clarify" &&
    !remaining.length &&
    !bareConfirm &&
    (prefs.length || limits.length || diets.length || maxEta !== undefined || intent.positive_query)
      ? "search"
      : intent.action;

  return {
    ...intent,
    action: nextAction,
    ...(prefs.length ? { preference_changes: prefs } : {}),
    ...(limits.length ? { limits } : {}),
    ...(diets.length ? { dietary_additions: diets } : {}),
    ...(maxEta !== undefined ? { max_eta: maxEta } : {}),
    unresolved_terms: remaining,
  };
}

const ANAPHORIC_CART_REF_RE =
  /^(?:(?:the|my)\s+)?(?:it|that|this|same|previous|last|order|item|dish|one|that one|this one|last one|previous one|same one|(?:previous|last|recent)\s+(?:main\s+)?(?:order|item|dish|one)|pich+la(?:\s+(?:item|order|dish))?|wo\s+wala|wahi)$/i;

const ORDINAL_MAP = [
  [/\b(?:first|1st|pehla|pehli)\b/i, 0],
  [/\b(?:second|2nd|doosra|dusra|doosri|dusri)\b/i, 1],
  [/\b(?:third|3rd|teesra|tisra|teesri|tisri)\b/i, 2],
  [/\b(?:fourth|4th|chautha|chauthi)\b/i, 3],
  [/\b(?:fifth|5th|paanchva|panchva|paanchwa)\b/i, 4],
  [/\b(?:sixth|6th)\b/i, 5],
];

export function parseCartOrdinalIndex(ref) {
  const cleanRef = String(ref ?? "")
    .trim()
    .toLowerCase();
  if (!cleanRef) return null;
  for (const [pattern, index] of ORDINAL_MAP) {
    if (pattern.test(cleanRef)) return index;
  }
  return null;
}

export function matchCartItems(items, ref, lastCartItemId = null) {
  if (!items?.length) return [];
  const cleanRef = String(ref ?? "")
    .trim()
    .toLowerCase();
  if (!cleanRef || ANAPHORIC_CART_REF_RE.test(cleanRef)) {
    if (lastCartItemId) {
      const last = items.find(
        (item) => item.dish_id.toLowerCase() === lastCartItemId.toLowerCase()
      );
      if (last) return [last];
    }
    return [items[items.length - 1]];
  }
  const ordinalIdx = parseCartOrdinalIndex(cleanRef);
  if (ordinalIdx !== null) {
    return ordinalIdx < items.length ? [items[ordinalIdx]] : [];
  }
  const exact = items.filter(
    (item) =>
      item.dish_id.toLowerCase() === cleanRef ||
      item.name.toLowerCase() === cleanRef ||
      item.name.toLowerCase().replace(/\s+\([^)]*\)$/, "") === cleanRef
  );
  if (exact.length) return exact;

  const substr = items.filter((item) => {
    const lowerName = item.name.toLowerCase();
    const baseName = lowerName.replace(/\s+\([^)]*\)$/, "").trim();
    return lowerName.includes(cleanRef) || (baseName.length > 2 && cleanRef.includes(baseName));
  });
  if (substr.length) return substr;

  const refTokens = cleanRef.split(/[^\p{L}\p{N}]+/u).filter((t) => t.length > 2);
  if (!refTokens.length) return [];
  return items.filter((item) => {
    const nameTokens = item.name.toLowerCase().split(/[^\p{L}\p{N}]+/u);
    return refTokens.every((rt) => nameTokens.some((nt) => nt === rt || nt.startsWith(rt)));
  });
}

export function computeNextQuantity(currentQuantity, quantityOperation, quantity) {
  const delta = quantity ?? 1;
  if (quantityOperation === "increment") {
    return currentQuantity + delta;
  }
  if (quantityOperation === "decrement") {
    return currentQuantity - delta;
  }
  return quantity ?? currentQuantity;
}

/**
 * Execute an interpreted user message turn through MCP tools and emit SSE events.
 */
export async function handleMessageTurn({
  user,
  conversation,
  message,
  requestId,
  settings,
  emit,
  language = "en",
}) {
  const { mcpClient, close } = await createGenieMcpClient({ user, requestId, settings });

  async function callMcp(name, args) {
    emit("progress", { step: name });
    const res = await mcpClient.callTool({ name, arguments: args });
    emit("tool_summary", {
      tool: name,
      ok: !res.isError,
      ...(res.isError ? { code: res.structuredContent?.code } : {}),
    });
    return res;
  }

  function rememberCartDish(dishId) {
    if (!dishId) return;
    conversation.selectedEntityIds = [
      dishId,
      ...(conversation.selectedEntityIds ?? []).filter((id) => id !== dishId),
    ].slice(0, 10);
  }

  async function addDish(dishId, quantity, restaurantId, rememberedDish) {
    const result = await callMcp("add_to_cart", {
      dish_id: dishId,
      quantity,
      ...(restaurantId ? { restaurant_id: restaurantId } : {}),
      operation_id: `${requestId}-add`,
    });
    if (result.isError) {
      emit("error", result.structuredContent);
      return;
    }
    const cart = result.structuredContent;
    rememberCartDish(dishId);
    emit("snapshot", { kind: "cart", cart }, cart.cart_version);
    const totalCount = cart.items.reduce((sum, item) => sum + item.quantity, 0);
    const highValueLimit = (settings.competition?.high_value?.amount_paise ?? 200_000) / 100;
    const highValueNote =
      cart.total > highValueLimit
        ? localize(
            language,
            ` Quick heads-up: your cart is over ₹${highValueLimit.toLocaleString("en-IN")}, so I'll ask for one extra confirm before placing it!`,
            ` छोटा-सा heads-up: आपका cart ₹${highValueLimit.toLocaleString("en-IN")} से ज़्यादा है, order place करने से पहले एक बार फिर confirm पूछूँगा!`
          )
        : "";
    emit("message", {
      text: localize(
        language,
        `${rememberedDish ? "Added " + rememberedDish + " to your cart." : "Yay, added to your cart!"} You now have ${totalCount} ${totalCount === 1 ? "item" : "items"} totaling ₹${cart.total}.${highValueNote} Want to add anything else, or ready to check out?`,
        `Yay, cart में add हो गया! अब ${totalCount} item(s) हैं और total ₹${cart.total} है।${highValueNote} कुछ और जोड़ना है या checkout करें?`
      ),
      grounded: true,
    });
  }

  async function runSearchAndEmit({
    searchArgs,
    requestedQuery,
    fallbackModeOverride = null,
    isVagueQuery = false,
  }) {
    if (await reportClosed(searchArgs.restaurant_name || searchArgs.query)) return;
    const sRes = await callMcp("search_restaurants", searchArgs);
    if (sRes.isError) {
      emit("error", sRes.structuredContent);
      return;
    }
    const evidence = sRes.structuredContent.restaurants.flatMap((r) => r.dishes);
    const exclusions = sRes.structuredContent.allergen_exclusions;
    conversation.selectedEntityIds = evidence.slice(0, 10).map((d) => d.dish_id);

    const serverSuggestion = sRes.structuredContent.suggestion_context;
    let suggestionContext = null;
    if (fallbackModeOverride) {
      suggestionContext = {
        mode:
          serverSuggestion?.mode === "relaxed_filters"
            ? "add_relaxed_filters"
            : fallbackModeOverride,
        relaxed_filters: serverSuggestion?.relaxed_filters ?? [],
        ...(requestedQuery ? { requested_query: requestedQuery } : {}),
        applied_constraints: sRes.structuredContent.applied_constraints,
      };
    } else if (serverSuggestion) {
      suggestionContext = {
        ...serverSuggestion,
        ...(requestedQuery && !serverSuggestion.requested_query
          ? { requested_query: requestedQuery }
          : {}),
        applied_constraints: sRes.structuredContent.applied_constraints,
      };
    } else if (isVagueQuery) {
      suggestionContext = {
        mode: "vague_query",
        relaxed_filters: [],
        ...(requestedQuery ? { requested_query: requestedQuery } : {}),
        applied_constraints: sRes.structuredContent.applied_constraints,
      };
    }

    const unavailable = !evidence.length && (searchArgs.restaurant_name || searchArgs.quantity > 1);
    const alternative = ["similar_within_filters", "relaxed_filters"].includes(
      serverSuggestion?.mode
    );
    const summary = unavailable
      ? {
          summary: searchArgs.restaurant_name
            ? localize(
                language,
                "I couldn't find eligible dishes at " +
                  searchArgs.restaurant_name +
                  " in " +
                  user.address.city +
                  ". Should I check other restaurants?",
                user.address.city +
                  " में इस restaurant पर matching dishes नहीं मिलीं। दूसरे restaurants देखूँ?"
              )
            : localize(
                language,
                "I couldn't find " +
                  searchArgs.quantity +
                  " eligible portions in " +
                  user.address.city +
                  " within your ₹" +
                  user.budgetPaise / 100 +
                  " profile budget. Your cart is unchanged. Would you like fewer portions?",
                "आपके budget में इतनी portions नहीं मिलीं। कम quantity देखूँ?"
              ),
          selected_evidence_ids: [],
        }
      : exclusions
        ? {
            summary: allergenExclusionSummary(requestedQuery, exclusions, evidence, language),
            selected_evidence_ids: evidence.slice(0, 3).map((d) => d.evidence_id),
            fallback: false,
          }
        : alternative
          ? catalogueSummary(evidence, language, suggestionContext)
          : await generateSummary(message, evidence, settings, language, suggestionContext);
    emit("snapshot", { kind: "search", result: sRes.structuredContent });
    emit("message", {
      text: isVagueQuery
        ? summary.summary
            .split("?", 1)[0]
            .replace(/[^.!]*$/, "")
            .trim() +
          localize(
            language,
            " What dish or cuisine would you like?",
            " कौन सी dish या cuisine पसंद है?"
          )
        : summary.summary,
      selected_evidence_ids: summary.selected_evidence_ids,
      grounded: true,
      fallback: !alternative && summary.fallback,
      response_source:
        unavailable || exclusions || alternative
          ? "policy"
          : summary.fallback
            ? "catalogue"
            : "generator",
    });
  }

  async function reportClosed(reference, checkOpen = false) {
    if (!reference) return false;
    const head = await activeCatalogue();
    if (!head) return false;
    const key = reference.trim().replace(/[?!.]+$/, "");
    const venue = await catalogueCollections().restaurants.findOne(
      {
        revision: head.revision,
        city: user.address.city,
        ...(/^R\d+$/i.test(key) ? { id: key.toUpperCase() } : { name: key }),
      },
      { collation: { locale: "en", strength: 2 }, projection: { name: 1, is_open: 1 } }
    );
    if (!venue || (venue.is_open && !checkOpen)) return false;
    emit("message", {
      text: venue.is_open
        ? localize(
            language,
            `${venue.name} is open and taking orders.`,
            `${venue.name} खुला है और orders ले रहा है।`
          )
        : localize(
            language,
            `${venue.name} is closed and can’t take orders right now. Try searching for the dish without the restaurant name to see open options.`,
            `${venue.name} अभी बंद है और orders नहीं ले सकता। खुले restaurants के लिए सिर्फ़ dish का नाम खोजें।`
          ),
      grounded: true,
    });
    return true;
  }

  async function showCart() {
    const vRes = await callMcp("view_cart", {});
    if (vRes.isError) return emit("error", vRes.structuredContent);
    const cartData = vRes.structuredContent;
    const itemCount = cartData.items.reduce((sum, i) => sum + i.quantity, 0);
    emit("snapshot", { kind: "cart", cart: cartData }, cartData.cart_version);
    emit("message", {
      text: itemCount
        ? localize(
            language,
            `You've got ${itemCount} ${itemCount === 1 ? "item" : "items"} in your cart (${cartData.items.map((i) => i.quantity + " × " + i.name).join(", ")}) totaling ₹${cartData.total}. Say “preview” or tap Checkout whenever you're ready!`,
            `आपके cart में ${itemCount} item(s) हैं, total ₹${cartData.total}। Ready हों तो Checkout दबाइए!`
          )
        : localize(
            language,
            "Your cart is empty right now — tell me what you're craving and I'll find something delicious!",
            "आपका cart अभी खाली है — बताइए क्या खाने का मन है!"
          ),
      grounded: true,
    });
    return;
  }

  try {
    const memory = memoryIntent(message);
    if (memory?.kind === "cart") return await showCart();
    if (memory) {
      const answer = await answerFromOrders(user, memory);
      if (typeof answer === "string") {
        emit("message", { text: answer, grounded: true });
        return;
      }
      conversation.pendingAction = null;
      const { item, restaurantId, restaurant } = answer;
      await addDish(
        item.dishId,
        item.quantity,
        restaurantId,
        `${item.quantity} × ${item.name} from ${restaurant}`
      );
      return;
    }
    const namedAdd = parseNamedAdd(message);
    const availability =
      /^is\s+(.+?)\s+(?:open|closed|taking orders)(?: right now| now)?[?.!]*$/i.exec(
        message.trim()
      );
    if (availability && (await reportClosed(availability[1], true))) return;
    const venue = message.match(/\bfrom\s+([^,!?]+?)(?:,|[!?]|$)/i)?.[1];
    if (await reportClosed(namedAdd?.restaurant || venue)) return;
    if (namedAdd) {
      conversation.pendingAction = null;
      const matches = await findNamedAdd(user, namedAdd, settings.operations.eta);
      if (matches.length === 1) {
        await addDish(matches[0].dish_id, 1, matches[0].restaurant_id);
        return;
      }
      if (matches.length > 1) {
        const { restaurant_id, restaurantName } = matches[0];
        conversation.selectedEntityIds = matches.map((dish) => dish.dish_id);
        emit("snapshot", {
          kind: "menu",
          result: { restaurant_id, name: restaurantName, dishes: matches },
        });
        const choices = matches
          .map((dish) => `${dish.display_name} (${dish.dish_id})`)
          .join(" or ");
        emit("message", {
          text: `I found multiple matches at ₹${namedAdd.price}: ${choices}. Which would you like? Tap Add or type “add” followed by its dish ID. Your cart hasn't changed.`,
          grounded: true,
        });
        return;
      }
      await runSearchAndEmit({
        searchArgs: {
          query: namedAdd.dish,
          max_price: namedAdd.price,
          purpose: "order",
        },
        requestedQuery: namedAdd.dish,
        fallbackModeOverride: "add_no_exact_match",
      });
      return;
    }
    const pending = conversation.pendingAction;
    const choice = /^(?:swap\s+(\w+)\s+for\s+)?(D\d+)$/i.exec(message.trim());
    const continuingSwap =
      pending?.swapSource &&
      choice &&
      (!choice[1] || choice[1].toUpperCase() === pending.swapSource);
    if (continuingSwap && !pending.swapChoices.includes(choice[2].toUpperCase())) {
      emit("message", {
        text: "Which of the offered milder dish IDs would you like?",
        grounded: true,
      });
      return;
    }
    const existingCartSnapshot = await viewCart(user, settings).catch(() => ({ items: [] }));
    const existingCartItems = existingCartSnapshot.items ?? [];
    const cartItemIds = new Set(existingCartItems.map((item) => item.dish_id));
    const lastCartItemId =
      (conversation.selectedEntityIds ?? []).find((id) => cartItemIds.has(id)) ??
      existingCartItems[existingCartItems.length - 1]?.dish_id ??
      null;
    const rawIntent = continuingSwap
      ? {
          action: "replace",
          target_reference: pending.swapSource,
          positive_query: choice[2],
        }
      : await interpretTurn(
          message,
          {
            selected_entity_ids: conversation.selectedEntityIds,
            ...(existingCartItems.length
              ? {
                  cart_items: existingCartItems.map(({ dish_id, name, quantity }) => ({
                    dish_id,
                    name,
                    quantity,
                  })),
                  last_cart_item_id: lastCartItemId,
                }
              : {}),
          },
          settings,
          language
        );
    if (rawIntent.source) {
      emit("progress", {
        step: "interpret",
        source: rawIntent.source,
        action: rawIntent.action,
        status: rawIntent.status,
        retryAfter: rawIntent.retryAfter,
      });
    }
    const intent = normalizeDiscovery(
      await reconcileSupportedFilters(rawIntent, message),
      message,
      existingCartItems.length > 0
    );

    if (intent.action === "clarify" || intent.unresolved_terms?.length) {
      const pendingActionId = randomUUID();
      const wasApprovalPending =
        conversation.pendingAction?.type === "approval" ||
        conversation.pendingAction?.type === "challenge";
      conversation.pendingAction = {
        pendingActionId,
        type: "clarification",
      };
      const bareConfirm = /^(yes|ok|okay|confirm|place|haan|हां|हाँ|sure|go ahead)$/i.test(
        message.trim()
      );
      const terms = (intent.unresolved_terms ?? []).filter(Boolean);
      if (
        !bareConfirm &&
        !wasApprovalPending &&
        !terms.length &&
        !intent.restaurant_name &&
        !intent.limits?.length &&
        !intent.allergen_mentions?.length &&
        !intent.dietary_additions?.length &&
        intent.max_eta === undefined &&
        intent.min_spice === undefined
      ) {
        conversation.pendingAction = null;
        await runSearchAndEmit({
          searchArgs: { purpose: "order" },
          requestedQuery: message.trim(),
          isVagueQuery: true,
        });
        return;
      }
      const clarifyText =
        bareConfirm || wasApprovalPending
          ? localize(
              language,
              "No order was placed. Request a fresh preview, then type “yes” or use its confirmation button.",
              "Order place नहीं हुआ। नया preview खोलें, फिर “yes” लिखें या confirm button दबाएँ।"
            )
          : localize(
              language,
              `I can't verify “${terms.join(", ")}” from the menu labels. What would you like instead?`,
              `सही options दिखाने के लिए — मैं menu labels से “${terms.join(", ")}” अपने आप verify नहीं कर सकता। बताइए आप इसकी जगह क्या ट्राई करना चाहेंगे?`
            );
      emit("message", {
        text: clarifyText,
        grounded: true,
      });
      return;
    }

    // Any new substantive turn suspends prior checkout approval.
    conversation.pendingAction = null;

    const persistLimits = intent.action === "set_constraints" ? intent.limits : undefined;
    if (
      intent.action !== "browse" &&
      (intent.dietary_additions?.length ||
        intent.allergen_mentions?.length ||
        persistLimits?.length)
    ) {
      const cRes = await callMcp("set_order_constraints", {
        ...(intent.dietary_additions?.[0] ? { diet: intent.dietary_additions[0] } : {}),
        ...(intent.allergen_mentions?.length ? { allergens: intent.allergen_mentions } : {}),
        ...(persistLimits?.length ? { limits: persistLimits } : {}),
        operation_id: `${requestId}-constraints`,
      });
      if (cRes.isError) {
        emit("error", cRes.structuredContent);
        return;
      }
      emit(
        "snapshot",
        { kind: "cart", cart: cRes.structuredContent },
        cRes.structuredContent.cart_version
      );
    }

    if (intent.action === "set_constraints") {
      emit("message", {
        text: localize(
          language,
          "Got it! I've tucked your preferences safely into this order — tell me what you're craving and I'll find yummy matching dishes!",
          "समझ गया जी! मैंने इस order के लिए आपकी preferences save कर दी हैं — बताइए क्या खाने का मन है?"
        ),
        grounded: true,
      });
      return;
    }

    const prefMap = new Map(
      (intent.preference_changes ?? []).map((p) => [
        String(p.attribute ?? "")
          .toLowerCase()
          .trim(),
        String(p.value ?? "").trim(),
      ])
    );
    const cuisinePref = prefMap.get("cuisine") || undefined;
    const rawRating = prefMap.get("min_rating") ?? prefMap.get("rating");
    const minRatingPref =
      rawRating !== undefined && rawRating !== "" && Number.isFinite(Number(rawRating))
        ? Number(rawRating)
        : undefined;
    const unitLimit = intent.limits?.find(
      (l) => l.scope === "unit" && typeof l.amount === "number"
    );

    if (
      intent.action === "search" ||
      intent.action === "browse" ||
      (intent.action === "add" &&
        !intent.positive_query &&
        !intent.target_reference &&
        !existingCartItems.length)
    ) {
      const hasStructuredFilter = Boolean(
        intent.restaurant_name ||
        intent.quantity ||
        intent.min_spice ||
        cuisinePref ||
        minRatingPref !== undefined ||
        intent.dietary_additions?.length ||
        intent.allergen_mentions?.length ||
        intent.limits?.length ||
        intent.max_eta !== undefined
      );
      const rawQuery = intent.positive_query?.trim();
      const genericMealOrVague =
        !rawQuery ||
        /^(?:(?:something|anything|good|best|top|nice|tasty|yummy|delicious)\s+)?(?:for\s+)?(?:dinner|lunch|breakfast|brunch|snacks?|supper|meal|food|dishes?|items?|options?|anything|something)(?:\s+(?:please|tonight|today|now))?$/i.test(
          rawQuery
        );
      const genericOrRedundantQuery =
        rawQuery &&
        (genericMealOrVague ||
          (hasStructuredFilter &&
            (rawQuery.toLowerCase() === cuisinePref?.toLowerCase() ||
              /^(?:veg(?:etarian)?|jain|non-?veg|egg(?:etarian)?|food|dishes?|items?|meals?|options?|anything|something|good|best|top)(?:\s+(?:food|dishes?|items?|meals?|options?))*$/i.test(
                rawQuery
              ))));
      const cleanQuery = genericOrRedundantQuery ? undefined : rawQuery;

      await runSearchAndEmit({
        searchArgs: {
          ...(intent.min_spice ? { min_spice: intent.min_spice } : {}),
          ...(intent.restaurant_name ? { restaurant_name: intent.restaurant_name } : {}),
          ...(intent.quantity ? { quantity: intent.quantity } : {}),
          ...(cleanQuery ? { query: cleanQuery } : {}),
          ...(cuisinePref ? { cuisine: cuisinePref } : {}),
          ...(minRatingPref !== undefined ? { min_rating: minRatingPref } : {}),
          ...(intent.dietary_additions?.[0] ? { diet: intent.dietary_additions[0] } : {}),
          ...(intent.allergen_mentions?.length
            ? { excluded_allergens: intent.allergen_mentions }
            : {}),
          ...(unitLimit ? { max_price: unitLimit.amount } : {}),
          ...(intent.limits?.[0] ? { order_limit: intent.limits[0] } : {}),
          ...(intent.max_eta !== undefined ? { max_eta: intent.max_eta } : {}),
          purpose: intent.action === "browse" ? "browse" : "order",
        },
        requestedQuery: rawQuery || cuisinePref || message.trim(),
        isVagueQuery:
          !hasStructuredFilter &&
          (!cleanQuery ||
            /^(?:something|anything)\s+(?:nice|good|tasty|yummy|delicious)$/i.test(cleanQuery)),
      });
      return;
    }

    if (intent.action === "menu" && (intent.target_reference || intent.positive_query)) {
      let restaurantId = (intent.target_reference || intent.positive_query).trim();
      if (await reportClosed(restaurantId)) return;
      if (!/^R\d+$/i.test(restaurantId)) {
        const head = await activeCatalogue();
        if (head) {
          const needle = restaurantId.toLowerCase();
          const candidates = await catalogueCollections()
            .restaurants.find({
              revision: head.revision,
              city: user.address.city,
              is_open: true,
            })
            .project({ id: 1, name: 1 })
            .toArray();
          const exact = candidates.filter((r) => r.name.toLowerCase() === needle);
          const partial = exact.length
            ? exact
            : candidates.filter((r) => r.name.toLowerCase().includes(needle));
          if (partial.length === 1) {
            restaurantId = partial[0].id;
          } else if (partial.length > 1) {
            const names = partial
              .slice(0, 4)
              .map((r) => `${r.name} (${r.id})`)
              .join(", ");
            emit("message", {
              text: localize(
                language,
                `Multiple open restaurants match “${restaurantId}”: ${names}. Please specify which one.`,
                `“${restaurantId}” नाम से कई open restaurants मिले: ${names}। कृपया एक चुनें।`
              ),
              grounded: true,
            });
            return;
          }
        } else {
          restaurantId = restaurantId.toUpperCase();
        }
      } else {
        restaurantId = restaurantId.toUpperCase();
      }

      const mRes = await callMcp("get_menu", { restaurant_id: restaurantId });
      if (mRes.isError) {
        emit("error", mRes.structuredContent);
        return;
      }
      const summary = await generateSummary(
        message,
        mRes.structuredContent.dishes,
        settings,
        language
      );
      emit("snapshot", { kind: "menu", result: mRes.structuredContent });
      emit("message", { text: summary.summary, grounded: true, fallback: summary.fallback });
      return;
    }

    if (intent.action === "add") {
      if (intent.target_reference && /^D\d+$/i.test(intent.target_reference.trim())) {
        await addDish(intent.target_reference.trim().toUpperCase(), intent.quantity ?? 1);
        return;
      }

      const query = intent.positive_query || intent.target_reference;
      const hasQuantityEdit = ["set", "increment", "decrement"].includes(intent.quantity_operation);
      if (existingCartItems.length && (query || hasQuantityEdit)) {
        const cartMatches = matchCartItems(existingCartItems, query, lastCartItemId);
        if (cartMatches.length === 1) {
          const existingItem = cartMatches[0];
          if (intent.quantity_operation === "set" && typeof intent.quantity === "number") {
            const upRes = await callMcp("update_cart_item", {
              dish_id: existingItem.dish_id,
              quantity: intent.quantity,
              expected_cart_version: existingCartSnapshot.cart_version,
              operation_id: `${requestId}-update`,
            });
            if (upRes.isError) {
              emit("error", upRes.structuredContent);
              return;
            }
            rememberCartDish(existingItem.dish_id);
            emit(
              "snapshot",
              { kind: "cart", cart: upRes.structuredContent },
              upRes.structuredContent.cart_version
            );
            emit("message", {
              text: localize(
                language,
                `Done! I updated ${existingItem.name} to ${intent.quantity} in your cart — your new total is ₹${upRes.structuredContent.total}. Want anything else, or ready to check out?`,
                `हो गया जी! मैंने ${existingItem.name} की quantity ${intent.quantity} कर दी है — नया total ₹${upRes.structuredContent.total} है। कुछ और जोड़ें या checkout करें?`
              ),
              grounded: true,
            });
            return;
          }
          if (intent.quantity_operation === "decrement") {
            const nextQty = computeNextQuantity(
              existingItem.quantity,
              "decrement",
              intent.quantity
            );
            if (nextQty < 1) {
              const rmRes = await callMcp("remove_from_cart", {
                dish_id: existingItem.dish_id,
                expected_cart_version: existingCartSnapshot.cart_version,
                operation_id: `${requestId}-remove`,
              });
              if (rmRes.isError) {
                emit("error", rmRes.structuredContent);
                return;
              }
              emit(
                "snapshot",
                { kind: "cart", cart: rmRes.structuredContent },
                rmRes.structuredContent.cart_version
              );
              emit("message", {
                text: localize(
                  language,
                  `Removed ${existingItem.name} from your cart — your total is now ₹${rmRes.structuredContent.total}.`,
                  `${existingItem.name} cart से हटा दिया — अब total ₹${rmRes.structuredContent.total} है।`
                ),
                grounded: true,
              });
              return;
            }
            const upRes = await callMcp("update_cart_item", {
              dish_id: existingItem.dish_id,
              quantity: nextQty,
              expected_cart_version: existingCartSnapshot.cart_version,
              operation_id: `${requestId}-update`,
            });
            if (upRes.isError) {
              emit("error", upRes.structuredContent);
              return;
            }
            rememberCartDish(existingItem.dish_id);
            emit(
              "snapshot",
              { kind: "cart", cart: upRes.structuredContent },
              upRes.structuredContent.cart_version
            );
            emit("message", {
              text: localize(
                language,
                `Done! I updated ${existingItem.name} to ${nextQty} in your cart — your new total is ₹${upRes.structuredContent.total}.`,
                `हो गया जी! मैंने ${existingItem.name} की quantity ${nextQty} कर दी है — नया total ₹${upRes.structuredContent.total} है।`
              ),
              grounded: true,
            });
            return;
          }
          await addDish(
            existingItem.dish_id,
            intent.quantity ?? 1,
            existingCartSnapshot.restaurant_id
          );
          return;
        }
      }
      if (query) {
        const matches = await resolveAddCandidates(user, {
          query,
          quantity: intent.quantity ?? 1,
          maxEta: intent.max_eta,
          minSpice: intent.min_spice,
          userText: message,
          limits: intent.limits ?? [],
          diet: intent.dietary_additions?.[0],
          allergens: intent.allergen_mentions ?? [],
          etaPolicy: settings.operations.eta,
        });
        if (matches.length === 1) {
          await addDish(matches[0].dish_id, intent.quantity ?? 1, matches[0].restaurant_id);
          return;
        }
        if (matches.length > 1) {
          const shown = matches.slice(0, 10);
          conversation.selectedEntityIds = shown.map((dish) => dish.dish_id);
          const sameRestaurant = shown.every((d) => d.restaurant_id === shown[0].restaurant_id);
          if (sameRestaurant) {
            emit("snapshot", {
              kind: "menu",
              result: {
                restaurant_id: shown[0].restaurant_id,
                name: shown[0].restaurantName,
                dishes: shown,
              },
            });
          } else {
            const grouped = new Map();
            for (const dish of shown) {
              let group = grouped.get(dish.restaurant_id);
              if (!group) {
                group = {
                  restaurant_id: dish.restaurant_id,
                  name: dish.restaurantName,
                  dishes: [],
                };
                grouped.set(dish.restaurant_id, group);
              }
              group.dishes.push(dish);
            }
            emit("snapshot", {
              kind: "search",
              result: { restaurants: [...grouped.values()] },
            });
          }
          const choices = shown
            .slice(0, 4)
            .map(
              (dish) =>
                `${dish.display_name} from ${dish.restaurantName} (₹${dish.price}, ${dish.dish_id})`
            )
            .join(", ");
          emit("message", {
            text: localize(
              language,
              `Ooh, I found ${matches.length} yummy matches: ${choices}. Which one catches your eye? Tap Add or type “add <dish_id>” — your cart hasn't changed yet!`,
              `वाह, ${matches.length} yummy options मिले: ${choices}। जो पसंद आए उस पर Add दबाइए या “add <dish_id>” लिखिए — cart अभी बदला नहीं है!`
            ),
            grounded: true,
          });
          return;
        }
        await runSearchAndEmit({
          searchArgs: {
            query,
            ...(intent.quantity ? { quantity: intent.quantity } : {}),
            ...(intent.min_spice ? { min_spice: intent.min_spice } : {}),
            ...(cuisinePref ? { cuisine: cuisinePref } : {}),
            ...(minRatingPref !== undefined ? { min_rating: minRatingPref } : {}),
            ...(intent.dietary_additions?.[0] ? { diet: intent.dietary_additions[0] } : {}),
            ...(intent.allergen_mentions?.length
              ? { excluded_allergens: intent.allergen_mentions }
              : {}),
            ...(unitLimit ? { max_price: unitLimit.amount } : {}),
            ...(intent.limits?.[0] ? { order_limit: intent.limits[0] } : {}),
            ...(intent.max_eta !== undefined ? { max_eta: intent.max_eta } : {}),
            purpose: "order",
          },
          requestedQuery: query,
          fallbackModeOverride: "add_no_exact_match",
        });
        return;
      }
      await runSearchAndEmit({
        searchArgs: {
          ...(cuisinePref ? { cuisine: cuisinePref } : {}),
          ...(minRatingPref !== undefined ? { min_rating: minRatingPref } : {}),
          ...(intent.dietary_additions?.[0] ? { diet: intent.dietary_additions[0] } : {}),
          ...(intent.allergen_mentions?.length
            ? { excluded_allergens: intent.allergen_mentions }
            : {}),
          ...(unitLimit ? { max_price: unitLimit.amount } : {}),
          ...(intent.limits?.[0] ? { order_limit: intent.limits[0] } : {}),
          ...(intent.max_eta !== undefined ? { max_eta: intent.max_eta } : {}),
          purpose: "order",
        },
        requestedQuery: message.trim(),
        isVagueQuery: true,
      });
      return;
    }

    if (["remove", "update", "replace"].includes(intent.action)) {
      const vRes = await callMcp("view_cart", {});
      if (vRes.isError) {
        emit("error", vRes.structuredContent);
        return;
      }
      const currentCart = vRes.structuredContent;
      if (continuingSwap && currentCart.cart_version !== pending.swapVersion) {
        emit("message", {
          text: "Your cart changed. Which item should I swap now?",
          grounded: true,
        });
        return;
      }
      const matchedItems = matchCartItems(
        currentCart.items,
        intent.target_reference,
        lastCartItemId
      );

      if (matchedItems.length !== 1) {
        if (!currentCart.items.length) {
          emit("message", {
            text: localize(
              language,
              "Your cart is empty right now! Which dish would you like to add?",
              "आपका cart अभी खाली है! बताइए कौन-सी dish add करें?"
            ),
            grounded: true,
          });
          return;
        }
        const itemSummary = currentCart.items
          .map((item) => `${item.quantity} × ${item.name} (${item.dish_id})`)
          .join(", ");
        const requestedOrdinal = parseCartOrdinalIndex(intent.target_reference);
        if (requestedOrdinal !== null && requestedOrdinal >= currentCart.items.length) {
          const count = currentCart.items.length;
          emit("message", {
            text: localize(
              language,
              `Ooh, you only have ${count} ${count === 1 ? "dish" : "dishes"} in your cart right now: ${itemSummary}. Did you mean to change ${count === 1 ? "that one" : "one of those"}?`,
              `अरे, आपके cart में अभी सिर्फ़ ${count} dish है: ${itemSummary}। क्या आप इसे बदलना चाहते हैं?`
            ),
            grounded: true,
          });
          return;
        }
        emit("message", {
          text: localize(
            language,
            `Just to make sure I pick the right one — here's what's in your cart: ${itemSummary}. Which dish would you like me to change?`,
            `पक्का करने के लिए — आपके cart में अभी ये है: ${itemSummary}। बताइए कौन-सी dish बदलनी है?`
          ),
          grounded: true,
        });
        return;
      }

      const targetItem = matchedItems[0];

      if (intent.action === "remove" || intent.quantity_operation === "remove") {
        const rmRes = await callMcp("remove_from_cart", {
          dish_id: targetItem.dish_id,
          expected_cart_version: currentCart.cart_version,
          operation_id: `${requestId}-remove`,
        });
        if (rmRes.isError) {
          emit("error", rmRes.structuredContent);
          return;
        }
        emit(
          "snapshot",
          { kind: "cart", cart: rmRes.structuredContent },
          rmRes.structuredContent.cart_version
        );
        emit("message", {
          text: localize(
            language,
            `Removed ${targetItem.name}. Cart total: INR ${rmRes.structuredContent.total}.`,
            `${targetItem.name} cart से हटा दिया। Total ${rmRes.structuredContent.total} रुपये है।`
          ),
          grounded: true,
        });
        return;
      }

      if (intent.action === "update") {
        if (
          intent.quantity == null &&
          !["increment", "decrement"].includes(intent.quantity_operation)
        ) {
          emit("message", { text: "What quantity would you like?", grounded: true });
          return;
        }
        const nextQty = computeNextQuantity(
          targetItem.quantity,
          intent.quantity_operation,
          intent.quantity
        );
        if (!nextQty || nextQty < 1) {
          const rmRes = await callMcp("remove_from_cart", {
            dish_id: targetItem.dish_id,
            expected_cart_version: currentCart.cart_version,
            operation_id: `${requestId}-remove`,
          });
          if (rmRes.isError) {
            emit("error", rmRes.structuredContent);
            return;
          }
          emit(
            "snapshot",
            { kind: "cart", cart: rmRes.structuredContent },
            rmRes.structuredContent.cart_version
          );
          emit("message", {
            text: localize(
              language,
              `Removed ${targetItem.name}. Cart total: INR ${rmRes.structuredContent.total}.`,
              `${targetItem.name} cart से हटा दिया।`
            ),
            grounded: true,
          });
          return;
        }
        const upRes = await callMcp("update_cart_item", {
          dish_id: targetItem.dish_id,
          quantity: nextQty,
          expected_cart_version: currentCart.cart_version,
          operation_id: `${requestId}-update`,
        });
        if (upRes.isError) {
          emit("error", upRes.structuredContent);
          return;
        }
        rememberCartDish(targetItem.dish_id);
        emit(
          "snapshot",
          { kind: "cart", cart: upRes.structuredContent },
          upRes.structuredContent.cart_version
        );
        emit("message", {
          text: localize(
            language,
            `Done! I updated ${targetItem.name} to ${nextQty} in your cart — your new total is ₹${upRes.structuredContent.total}.`,
            `हो गया जी! ${targetItem.name} की quantity ${nextQty} कर दी है — नया total ₹${upRes.structuredContent.total} है।`
          ),
          grounded: true,
        });
        return;
      }

      if (intent.action === "replace") {
        const rawNew = intent.positive_query?.trim() ?? "";
        const milder =
          Boolean(continuingSwap) || /\b(?:less spicy|milder|kam teekha)\b/i.test(message);
        let newDishId = /^D\d+$/i.test(rawNew) ? rawNew.toUpperCase() : null;
        if (milder) {
          const menu = await callMcp("get_menu", {
            restaurant_id: currentCart.restaurant_id,
            purpose: "browse",
          });
          if (menu.isError) {
            emit("error", menu.structuredContent);
            return;
          }
          const dishes = menu.structuredContent.dishes;
          const source = dishes.find((d) => d.dish_id === targetItem.dish_id);
          const query = rawNew
            .replace(/\b(?:something|anything|a dish|less spicy|milder|kam teekha)\b/gi, "")
            .trim()
            .toLowerCase();
          const quantity = intent.quantity ?? targetItem.quantity;
          const candidates = dishes.filter((d) => {
            if (
              !Number.isFinite(source?.spice) ||
              !Number.isFinite(d.spice) ||
              d.spice >= source.spice
            )
              return false;
            if (
              query &&
              d.dish_id.toLowerCase() !== query &&
              !d.display_name.toLowerCase().includes(query)
            )
              return false;
            const total = currentCart.total - targetItem.line_total + d.price * quantity;
            return (
              Math.round(total * 100) <= user.budgetPaise &&
              currentCart.active_limits.every((limit) => {
                const price = limit.scope === "unit" ? d.price : total;
                const cap = limit.amount * (limit.scope === "person" ? limit.diners : 1);
                return limit.comparison === "lt" ? price < cap : price <= cap;
              })
            );
          });
          if (candidates.length !== 1) {
            if (candidates.length) {
              conversation.pendingAction = {
                type: "clarification",
                pendingActionId: randomUUID(),
                swapSource: targetItem.dish_id,
                swapVersion: currentCart.cart_version,
                swapChoices: candidates.slice(0, 4).map((d) => d.dish_id),
              };
            }
            const options = candidates
              .slice(0, 4)
              .map((d) => d.display_name + " (" + d.dish_id + ", spice " + d.spice + ")")
              .join(", ");
            emit("message", {
              grounded: true,
              text: options
                ? localize(
                    language,
                    "Which milder dish would you like? " +
                      options +
                      ". Reply “swap " +
                      targetItem.dish_id +
                      " for <dish ID>”.",
                    "कौन सी कम spicy dish चाहिए? " +
                      options +
                      ". Reply “swap " +
                      targetItem.dish_id +
                      " for <dish ID>”."
                  )
                : localize(
                    language,
                    "I couldn't verify a milder match. Which other dish would you like?",
                    "कम spicy option नहीं मिला। कौन सी दूसरी dish चाहिए?"
                  ),
            });
            return;
          }
          newDishId = candidates[0].dish_id;
        } else if (!rawNew) {
          emit("message", {
            text: "Which dish should replace " + targetItem.name + "?",
            grounded: true,
          });
          return;
        } else if (!newDishId) {
          const candidates = (
            await resolveAddCandidates(user, {
              query: rawNew,
              userText: message,
              limits: intent.limits ?? [],
              etaPolicy: settings.operations.eta,
            })
          ).filter((d) => d.restaurant_id === currentCart.restaurant_id);
          if (candidates.length === 1) {
            newDishId = candidates[0].dish_id;
          } else {
            emit("message", {
              text: localize(
                language,
                candidates.length
                  ? "Which replacement dish should I use? Please give its name or ID."
                  : "No eligible replacement dish matched at your current cart's restaurant.",
                candidates.length
                  ? "इस restaurant में कई matching dishes मिलीं। कृपया exact dish या ID बताइए।"
                  : "इस restaurant में कोई matching eligible replacement dish नहीं मिली।"
              ),
              grounded: true,
            });
            return;
          }
        }
        const repRes = await callMcp("replace_cart_item", {
          old_dish_id: targetItem.dish_id,
          new_dish_id: newDishId,
          ...(milder ? { require_less_spicy: true } : {}),
          ...(intent.quantity ? { quantity: intent.quantity } : {}),
          expected_cart_version: currentCart.cart_version,
          operation_id: `${requestId}-replace`,
        });
        if (repRes.isError) {
          emit("error", repRes.structuredContent);
          return;
        }
        emit(
          "snapshot",
          { kind: "cart", cart: repRes.structuredContent },
          repRes.structuredContent.cart_version
        );
        emit("message", {
          text: localize(
            language,
            `Replaced item in cart. Total: INR ${repRes.structuredContent.total}.`,
            `Cart item बदल दिया गया है। Total ${repRes.structuredContent.total} रुपये है।`
          ),
          grounded: true,
        });
        return;
      }
    }

    if (intent.action === "view_cart") return await showCart();

    if (intent.action === "clear") {
      const clRes = await callMcp("clear_cart", { operation_id: `${requestId}-clear` });
      emit(
        "snapshot",
        { kind: "cart", cart: clRes.structuredContent },
        clRes.structuredContent.cart_version
      );
      emit("message", {
        text: localize(
          language,
          "All cleared! Your cart is empty whenever you're ready to start fresh.",
          "Cart खाली कर दिया है! जब चाहें नया order शुरू करें।"
        ),
        grounded: true,
      });
      return;
    }

    if (intent.action === "preview") {
      const pRes = await callMcp("preview_order", { operation_id: `${requestId}-preview` });
      if (pRes.isError) {
        emit("error", pRes.structuredContent);
        return;
      }
      const preview = pRes.structuredContent;
      conversation.pendingAction = {
        pendingActionId: preview.pending_action_id,
        type: "approval",
        confirmationId: preview.confirmation_id,
        amount: preview.cart.total,
        expiresAt: new Date(preview.expires_at),
      };
      emit("snapshot", { kind: "preview", preview }, preview.cart.cart_version);
      emit("decision_request", {
        pending_action_id: preview.pending_action_id,
        kind: "approval",
        preview,
        expected_turn_version: conversation.turnVersion,
      });
      emit("message", {
        text: localize(
          language,
          `Your total is ₹${preview.cart.total} and delivery should take about ${preview.eta_minutes} minutes. Review the items, then type “yes” or use the confirmation button.`,
          `आपका total ₹${preview.cart.total} है और delivery में लगभग ${preview.eta_minutes} मिनट लगेंगे। Items check करके “yes” लिखें या confirm button दबाएँ।`
        ),
        grounded: true,
      });
      return;
    }

    if (intent.action === "track") {
      let orderId = intent.target_reference?.trim();
      if (!orderId) {
        const recent = await listOrders(user, 5);
        const active = recent.filter((o) => !["DELIVERED", "CANCELLED"].includes(o.status));
        orderId = (active[0] ?? recent[0])?.order_id;
        if (!orderId) {
          emit("message", {
            text: localize(
              language,
              "You don't have any orders yet — once you place one, you can track every step live right here!",
              "आपका अभी कोई order नहीं है — order करने के बाद यहीं live track कर सकेंगे।"
            ),
            grounded: true,
          });
          return;
        }
      }
      const tRes = await callMcp("track_order", { order_id: orderId });
      if (tRes.isError) {
        emit("error", tRes.structuredContent);
        return;
      }
      const tracked = tRes.structuredContent;
      const prettyStatus = tracked.status.toLowerCase().replaceAll("_", " ");
      emit("snapshot", { kind: "order", order: tracked }, tracked.status_version);
      emit("message", {
        text:
          tracked.status === "DELIVERED"
            ? localize(
                language,
                "Your order has been delivered — enjoy your meal! Hope it's delicious!",
                "आपका order deliver हो गया है — enjoy your meal! उम्मीद है खाना बढ़िया होगा!"
              )
            : localize(
                language,
                `Your order is currently ${prettyStatus}${tracked.delivery_at && tracked.status !== "CANCELLED" ? ` (about ${Math.min(tracked.eta_minutes, Math.max(0, Math.ceil((Date.parse(tracked.delivery_at) - Date.now()) / 60000)))} min left)` : ""}.`,
                `आपके order का status अभी ${prettyStatus} है।`
              ),
        grounded: true,
      });
      return;
    }

    if (intent.action === "cancel") {
      let orderId = intent.target_reference?.trim();
      if (!orderId) {
        const recent = await listOrders(user, 5);
        const cancellable = recent.filter((o) => o.cancellable);
        if (cancellable.length > 1) {
          const ids = cancellable.map((o) => o.order_id).join(", ");
          emit("message", {
            text: localize(
              language,
              `You have multiple active orders (${ids}). Specify “cancel <order_id>”.`,
              `आपके कई active orders हैं (${ids})। कृपया “cancel <order_id>” लिखें।`
            ),
            grounded: true,
          });
          return;
        }
        orderId = (cancellable[0] ?? recent[0])?.order_id;
        if (!orderId) {
          emit("message", {
            text: localize(
              language,
              "You don't have an order to cancel.",
              "Cancel करने के लिए कोई order नहीं मिला।"
            ),
            grounded: true,
          });
          return;
        }
      }
      const caRes = await callMcp("cancel_order", {
        order_id: orderId,
        operation_id: `${requestId}-cancel`,
      });
      if (caRes.isError) {
        emit("error", caRes.structuredContent);
        return;
      }
      emit(
        "snapshot",
        { kind: "order", order: caRes.structuredContent },
        caRes.structuredContent.status_version
      );
      emit("message", {
        text: localize(
          language,
          `Order ${caRes.structuredContent.order_id} status: ${caRes.structuredContent.status}.`,
          `आपके order का status ${caRes.structuredContent.status} है।`
        ),
        grounded: true,
      });
      return;
    }

    emit("message", {
      text: localize(
        language,
        "Please specify a dish, restaurant, or action (search, add, preview, track, cancel).",
        "बताइए कौन-सी dish या restaurant चाहिए, या order के साथ क्या करना है।"
      ),
      grounded: true,
    });
  } finally {
    await close();
  }
}

export { createGenieMcpClient };
