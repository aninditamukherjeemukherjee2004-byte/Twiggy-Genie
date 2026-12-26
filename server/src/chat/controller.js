import { Client } from "@modelcontextprotocol/sdk/client";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { randomUUID } from "node:crypto";
import { catalogueCollections } from "../db/indexes.js";
import { createMcpServer } from "../mcp/tools.js";
import { activeCatalogue } from "../services/catalogue/publish.js";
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
  const trackMatch = /^(?:track(?:\s+(?:my\s+)?order)?|where\s+is\s+my\s+order)(?:\s+#?([A-Za-z0-9_-]+))?$/i.exec(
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
  return {
    action: "search",
    positive_query: query || text,
    evidence_spans: [{ field: "positive_query", text }],
    unresolved_terms: [],
  };
}

async function interpretTurn(userText, context, settings, language) {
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

  const res = await fetch(`${settings.AI_SERVICE_URL}/interpret`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ user_text: userText, context }),
    signal: AbortSignal.timeout(settings.operations.retry.read.deadline_ms),
  });
  if (!res.ok) {
    if (language === "hinglish" && res.status === 429) return fallbackInterpret(userText, language);
    throw Object.assign(new Error("Could not interpret request clearly"), {
      status: 422,
      code: "INTERPRETATION_FAILED",
      recoveryAction: "Rephrase your request with clear dish or action details.",
    });
  }
  const data = await res.json();
  return data.intent;
}

function catalogueSummary(evidence, language) {
  const summary = deterministicEvidenceSummary(evidence);
  if (language !== "hinglish") return summary;
  const options = evidence.filter((dish) =>
    summary.selected_evidence_ids.includes(dish.evidence_id)
  );
  return {
    ...summary,
    summary: options.length
      ? "ये options match हुए। " +
        options.map((dish) => `${dish.display_name}, ${dish.price} रुपये`).join(". ") +
        "।"
      : "आपकी preferences से कोई dish match नहीं हुई।",
  };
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
      ? `Oops, ${dishLabel} choice तो बढ़िया है! लेकिन ${reason}। इसकी जगह ये safe options देखिए: ${options}।`
      : `Oops, ${dishLabel} choice तो बढ़िया है! लेकिन ${reason}। कोई और dish बताइए, मैं safe options ढूँढ दूँगा।`;
  }

  const reason = exclusions.unknown_coverage
    ? `its allergen details aren't listed and you have an active ${allergenList} allergy (safety first!)`
    : `it conflicts with your ${allergenList} allergy (safety first!)`;
  return options
    ? `Oops, great taste in ${dishLabel}! I left it out because ${reason}. Here are some tasty safe alternatives instead: ${options}.`
    : `Oops, great taste in ${dishLabel}! I had to skip it because ${reason}. Try another dish and I'll find safe options for you.`;
}

async function generateSummary(query, evidence, settings, language) {
  if (!settings.AI_SERVICE_URL) {
    return catalogueSummary(evidence, language);
  }
  try {
    const res = await fetch(`${settings.AI_SERVICE_URL}/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: query.slice(0, 500), evidence, language }),
      signal: AbortSignal.timeout(settings.operations.retry.read.deadline_ms),
    });
    if (!res.ok) {
      return catalogueSummary(evidence, language);
    }
    const reply = await res.json();
    return reply.fallback
      ? catalogueSummary(evidence, language)
      : validateGeneratedSummary(reply, evidence);
  } catch {
    return catalogueSummary(evidence, language);
  }
}

const RATING_TERM_RE =
  /(?:rating\s*(?:above|over|at\s*least|>=?|>|of)?\s*(\d(?:\.\d+)?)|(\d(?:\.\d+)?)\s*\+?\s*stars?)/i;
const ETA_TERM_RE =
  /(?:eta|delivery|under|within|less\s+than|below|in)?\s*(\d{1,3})\s*(?:min|mins|minutes)\b/i;
const PRICE_TERM_RE =
  /(?:(less\s+than|below|under)|(up\s*to|at\s*most|within|<=?))\s*(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d{1,2})?)/i;

async function reconcileSupportedFilters(intent, userText) {
  const unresolved = Array.isArray(intent.unresolved_terms) ? intent.unresolved_terms : [];
  if (!unresolved.length) return intent;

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

  async function addDish(dishId, quantity, restaurantId) {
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
    emit("snapshot", { kind: "cart", cart }, cart.cart_version);
    const totalCount = cart.items.reduce((sum, item) => sum + item.quantity, 0);
    emit("message", {
      text: localize(
        language,
        `Added to your cart! You now have ${totalCount} ${totalCount === 1 ? "item" : "items"} totaling ₹${cart.total}. Want to add anything else, or ready to check out?`,
        `Cart में add हो गया! अब ${totalCount} item(s) हैं और total ₹${cart.total} है। कुछ और जोड़ना है या checkout करें?`
      ),
      grounded: true,
    });
  }

  try {
    const namedAdd = parseNamedAdd(message);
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
          text: `I found multiple matches at ₹${namedAdd.price}: ${choices}. Tap Add on your choice, or type “add” followed by its dish ID. Your cart hasn't changed.`,
          grounded: true,
        });
        return;
      }
      emit("message", {
        text: "I couldn't find an eligible dish with that name and price at that restaurant. Check the menu for current options.",
        grounded: true,
      });
      return;
    }
    const rawIntent = await interpretTurn(
      message,
      { selected_entity_ids: conversation.selectedEntityIds },
      settings,
      language
    );
    const intent = await reconcileSupportedFilters(rawIntent, message);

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
      const clarifyText = bareConfirm || wasApprovalPending
        ? localize(
            language,
            "To place your order, please tap the approval button on the preview card so I know you've confirmed everything!",
            "Order place करने के लिए कृपया preview card पर confirm button दबाइए!"
          )
        : terms.length
          ? localize(
              language,
              `Just to make sure I get this right — I can't automatically filter for “${terms.join(", ")}” from the menu labels. Could you clarify what you'd like instead, or check with the restaurant?`,
              `सही options दिखाने के लिए — मैं menu labels से “${terms.join(", ")}” अपने आप verify नहीं कर सकता। कृपया बताइए आप क्या बदलना चाहेंगे?`
            )
          : localize(
              language,
              "I'd love to help! Tell me what dish, cuisine, price range, or restaurant you're in the mood for.",
              "बताइए आप कौन-सी dish, cuisine, budget या restaurant ढूँढ रहे हैं — मैं तुरंत अच्छे options निकाल दूँगा!"
            );
      emit("message", {
        text: clarifyText,
        grounded: true,
      });
      return;
    }

    // Any new substantive turn suspends prior checkout approval.
    conversation.pendingAction = null;

    const persistLimits =
      intent.action !== "add" && intent.action !== "browse" ? intent.limits : undefined;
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
          "Got it — I've updated your preferences for this order! Tell me what you're craving and I'll find matching dishes.",
          "ठीक है — मैंने इस order के लिए आपकी preferences update कर दी हैं! बताइए क्या खाना चाहते हैं?"
        ),
        grounded: true,
      });
      return;
    }

    const prefMap = new Map(
      (intent.preference_changes ?? []).map((p) => [
        String(p.attribute ?? "").toLowerCase().trim(),
        String(p.value ?? "").trim(),
      ])
    );
    const cuisinePref = prefMap.get("cuisine") || undefined;
    const rawRating = prefMap.get("min_rating") ?? prefMap.get("rating");
    const minRatingPref =
      rawRating !== undefined && rawRating !== "" && Number.isFinite(Number(rawRating))
        ? Number(rawRating)
        : undefined;
    const unitLimit = intent.limits?.find((l) => l.scope === "unit" && l.comparison === "lte");

    if (intent.action === "search" || intent.action === "browse") {
      const hasStructuredFilter = Boolean(
        cuisinePref ||
          minRatingPref !== undefined ||
          intent.dietary_additions?.length ||
          intent.allergen_mentions?.length ||
          intent.limits?.length ||
          intent.max_eta !== undefined
      );
      const rawQuery = intent.positive_query?.trim();
      const genericOrRedundantQuery =
        rawQuery &&
        hasStructuredFilter &&
        (rawQuery.toLowerCase() === cuisinePref?.toLowerCase() ||
          /^(?:veg(?:etarian)?|jain|non-?veg|egg(?:etarian)?|food|dishes?|items?|meals?|options?|anything|something|good|best|top)(?:\s+(?:food|dishes?|items?|meals?|options?))*$/i.test(
            rawQuery
          ));
      const cleanQuery = genericOrRedundantQuery ? undefined : rawQuery;

      const sRes = await callMcp("search_restaurants", {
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
      });
      if (sRes.isError) {
        emit("error", sRes.structuredContent);
        return;
      }
      const evidence = sRes.structuredContent.restaurants.flatMap((r) => r.dishes);
      const exclusions = sRes.structuredContent.allergen_exclusions;
      conversation.selectedEntityIds = evidence.slice(0, 10).map((d) => d.dish_id);
      const summary = exclusions
        ? {
            summary: allergenExclusionSummary(
              intent.positive_query,
              exclusions,
              evidence,
              language
            ),
            selected_evidence_ids: evidence.slice(0, 3).map((d) => d.evidence_id),
            fallback: false,
          }
        : await generateSummary(message, evidence, settings, language);
      emit("snapshot", { kind: "search", result: sRes.structuredContent });
      emit("message", {
        text: summary.summary,
        selected_evidence_ids: summary.selected_evidence_ids,
        grounded: true,
        fallback: summary.fallback,
      });
      return;
    }

    if (intent.action === "menu" && (intent.target_reference || intent.positive_query)) {
      let restaurantId = (intent.target_reference || intent.positive_query).trim();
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
            const names = partial.slice(0, 4).map((r) => `${r.name} (${r.id})`).join(", ");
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
      if (query) {
        const matches = await resolveAddCandidates(user, {
          query,
          userText: message,
          limits: intent.limits ?? [],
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
                group = { restaurant_id: dish.restaurant_id, name: dish.restaurantName, dishes: [] };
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
            .map((dish) => `${dish.display_name} from ${dish.restaurantName} (₹${dish.price}, ${dish.dish_id})`)
            .join(", ");
          emit("message", {
            text: localize(
              language,
              `I found ${matches.length} matching options: ${choices}. Tap Add on the one you want, or type “add <dish_id>”. Your cart hasn't changed.`,
              `${matches.length} matching options मिले: ${choices}। जो चाहिए उस पर Add दबाइए या “add <dish_id>” लिखिए। Cart अभी बदला नहीं है।`
            ),
            grounded: true,
          });
          return;
        }
        emit("message", {
          text: localize(
            language,
            `I couldn't find an eligible dish matching “${query}”. Try checking the menu or your filters.`,
            `“${query}” से match करने वाली कोई eligible dish नहीं मिली। Menu या filters check कीजिए।`
          ),
          grounded: true,
        });
        return;
      }
    }

    if (["remove", "update", "replace"].includes(intent.action)) {
      const vRes = await callMcp("view_cart", {});
      if (vRes.isError) {
        emit("error", vRes.structuredContent);
        return;
      }
      const currentCart = vRes.structuredContent;
      const ref = (intent.target_reference || "").trim();
      const lowerRef = ref.toLowerCase();
      const matchedItems = ref
        ? currentCart.items.filter(
            (item) =>
              item.dish_id.toLowerCase() === lowerRef ||
              item.name.toLowerCase() === lowerRef ||
              item.name.toLowerCase().includes(lowerRef)
          )
        : currentCart.items.length === 1
          ? currentCart.items
          : [];

      if (matchedItems.length !== 1) {
        emit("message", {
          text: localize(
            language,
            currentCart.items.length
              ? "Please specify which cart item you want to change."
              : "Your cart is currently empty.",
            currentCart.items.length
              ? "कृपया साफ़ बताइए cart के किस item को बदलना है।"
              : "आपका cart अभी खाली है।"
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
        const delta = intent.quantity ?? 1;
        const nextQty =
          intent.quantity_operation === "increment"
            ? targetItem.quantity + delta
            : intent.quantity_operation === "decrement"
              ? targetItem.quantity - delta
              : intent.quantity;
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
        emit(
          "snapshot",
          { kind: "cart", cart: upRes.structuredContent },
          upRes.structuredContent.cart_version
        );
        emit("message", {
          text: localize(
            language,
            `Updated ${targetItem.name} to ${nextQty}. Cart total: INR ${upRes.structuredContent.total}.`,
            `${targetItem.name} की quantity ${nextQty} कर दी गई है। Total ${upRes.structuredContent.total} रुपये है।`
          ),
          grounded: true,
        });
        return;
      }

      if (intent.action === "replace" && intent.positive_query) {
        const rawNew = intent.positive_query.trim();
        let newDishId = /^D\d+$/i.test(rawNew) ? rawNew.toUpperCase() : null;
        if (!newDishId) {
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
                  ? "Multiple replacement dishes matched at this restaurant. Please specify the exact dish name or ID."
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

    if (intent.action === "view_cart") {
      const vRes = await callMcp("view_cart", {});
      const cartData = vRes.structuredContent;
      const itemCount = cartData.items.reduce((sum, i) => sum + i.quantity, 0);
      emit("snapshot", { kind: "cart", cart: cartData }, cartData.cart_version);
      emit("message", {
        text: itemCount
          ? localize(
              language,
              `You've got ${itemCount} ${itemCount === 1 ? "item" : "items"} in your cart totaling ₹${cartData.total}. Say “preview” or tap Checkout whenever you're ready!`,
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
          `Here's your order summary — ₹${preview.cart.total} with an estimated delivery of ~${preview.eta_minutes} min. Take a look and tap Place order when you're good to go!`,
          `आपका order preview तैयार है — total ₹${preview.cart.total} और delivery लगभग ${preview.eta_minutes} मिनट। Confirm करने के लिए button दबाइए!`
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
                `Your order is currently ${prettyStatus}${tracked.status !== "CANCELLED" && tracked.eta_minutes != null ? ` (ETA ~${tracked.eta_minutes} min)` : ""}.`,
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
