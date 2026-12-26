/**
 * Build sanitized Dish evidence matching contracts/commerce.schema.json.
 * Never includes untrusted restaurant descriptions or user addresses.
 */
export function buildDishEvidence(dish, revision, travelMinutes) {
  const prepMinutes = dish.prep_minutes ?? undefined;
  return {
    dish_id: dish.id,
    restaurant_id: dish.restaurant_id,
    display_name: dish.name,
    price: dish.price,
    currency: "INR",
    diet_class: dish.veg_type,
    jain_status: dish.jain_friendly,
    listed_allergens: dish.allergens,
    coverage_status: dish.allergens === null ? "unknown" : "known",
    ...(dish.spice_level !== null && dish.spice_level !== undefined
      ? { spice: dish.spice_level }
      : {}),
    ...(dish.rating !== null && dish.rating !== undefined ? { rating: dish.rating } : {}),
    ...(prepMinutes !== undefined ? { prep_minutes: Math.ceil(prepMinutes) } : {}),
    ...(travelMinutes !== undefined ? { travel_minutes: travelMinutes } : {}),
    ...(dish.etaMinutes !== undefined ? { eta_minutes: dish.etaMinutes } : {}),
    eligible: true,
    reason_codes: [],
    evidence_id: `${revision}:${dish.id}`,
    catalogue_revision: revision,
  };
}

function formatConstraintNote(suggestionContext, language = "en") {
  const diet = suggestionContext?.applied_constraints?.diet;
  const allergens = suggestionContext?.applied_constraints?.allergens ?? [];
  const parts = [];
  if (diet === "jain") {
    parts.push(language === "hinglish" ? "Jain-friendly" : "Jain-friendly");
  } else if (diet === "veg") {
    parts.push(language === "hinglish" ? "pure veg" : "vegetarian");
  }
  if (allergens.length) {
    const labels = allergens.map((a) => String(a).replaceAll("_", " ")).join(", ");
    parts.push(language === "hinglish" ? `${labels} filter` : `${labels} exclusions`);
  }
  return parts.join(" & ");
}

/**
 * Build a deterministic card-backed summary when generation is unavailable or invalid.
 */
export function deterministicEvidenceSummary(evidence, suggestionContext = null, language = "en") {
  const eligible = evidence.filter((item) => item.eligible === true);
  if (!eligible.length) {
    return {
      selected_evidence_ids: [],
      explanation_categories: {},
      summary:
        language === "hinglish"
          ? "Aww, abhi aapki safety preferences ke saath koi open dish nahi mil paayi — thodi der mein try karein ya kuch aur craving batayein, main phir se dhoondh dunga!"
          : "Aww, I couldn't spot any open dishes matching your safety preferences right now — tell me another craving or check back soon and I'll hunt down something yummy for you!",
      grounded: true,
      fallback: true,
    };
  }

  const top = eligible.slice(0, 4);
  const picks = top
    .map((item) => `${item.display_name} (₹${item.price}${item.rating ? `, ★${item.rating}` : ""})`)
    .join(", ");
  const constraintNote = formatConstraintNote(suggestionContext, language);
  const mode = suggestionContext?.mode;
  const query = suggestionContext?.requested_query;
  const relaxed = suggestionContext?.relaxed_filters ?? [];

  let intro;
  if (language === "hinglish") {
    if (mode === "add_no_exact_match" || mode === "similar_within_filters") {
      intro = query
        ? `Aww, “${query}” ka exact match abhi nahi mila${mode === "add_no_exact_match" ? " (cart mein abhi kuch add nahi kiya hai)" : ""}! Par fikar mat karo — maine aapke liye sabse similar aur top-rated${constraintNote ? ` ${constraintNote}` : ""} picks nikale hain:`
        : `Aww, exact match abhi nahi mila — par maine aapke liye top-rated${constraintNote ? ` ${constraintNote}` : ""} picks nikale hain:`;
    } else if (mode === "add_relaxed_filters" || mode === "relaxed_filters") {
      const relaxedText = relaxed.length ? ` (${relaxed.join("/")} thoda flexible rakha hai)` : "";
      intro = query
        ? `Aww, “${query}” ke saare filters ke saath exact dish nahi mili${relaxedText}${mode === "add_relaxed_filters" ? " — cart abhi unchanged hai" : ""}! Maine aapki${constraintNote ? ` ${constraintNote}` : ""} preferences ka poora dhyan rakh kar ye yummy top-rated options suggest kiye hain:`
        : `Aww, saare filters ke saath exact match nahi mila${relaxedText}, par aapki${constraintNote ? ` ${constraintNote}` : ""} preferences ko follow karte hue ye top-rated picks dekhiye:`;
    } else if (mode === "vague_query") {
      intro = `Yay, mujhe choose karne do! Aapki${constraintNote ? ` ${constraintNote}` : ""} preferences ke hisaab se ye kuch super delicious aur top-rated picks hain:`;
    } else {
      intro = `Yay! Ye kuch yummy${constraintNote ? ` ${constraintNote}` : ""} options aapke liye match hue hain:`;
    }
    return {
      selected_evidence_ids: top.map((item) => item.evidence_id),
      explanation_categories: Object.fromEntries(
        top.map((item) => [item.evidence_id, ["verified_catalogue_match"]])
      ),
      summary: `${intro} ${picks}. Jo pasand aaye us par Add tap kar dijiye!`,
      grounded: true,
      fallback: true,
    };
  }

  if (mode === "add_no_exact_match" || mode === "similar_within_filters") {
    intro = query
      ? `I couldn't find an exact match for “${query}”. Your cart is unchanged. Other options${constraintNote ? ` (${constraintNote})` : ""} include`
      : `Aww, I couldn't find an exact match, so I rounded up some lovely top-rated${constraintNote ? ` ${constraintNote}` : ""} picks for you:`;
  } else if (mode === "add_relaxed_filters" || mode === "relaxed_filters") {
    const relaxedText = relaxed.length ? ` outside your requested ${relaxed.join(" and ")}` : "";
    intro = query
      ? `I couldn't find a match for “${query}”. Your cart is unchanged. Alternatives${relaxedText}${constraintNote ? ` (${constraintNote})` : ""} include`
      : `I couldn't find an exact match. Alternatives${relaxedText} include`;
  } else if (mode === "vague_query") {
    intro = `Ooh, leave it to me! Based on top ratings${constraintNote ? ` and your ${constraintNote} preferences` : ""}, here are some super delicious picks I'd love to recommend:`;
  } else {
    intro = `Ooh, I found some delicious${constraintNote ? ` ${constraintNote}` : ""} picks for you:`;
  }

  return {
    selected_evidence_ids: top.map((item) => item.evidence_id),
    explanation_categories: Object.fromEntries(
      top.map((item) => [item.evidence_id, ["verified_catalogue_match"]])
    ),
    summary: `${intro} ${picks}. Just tap Add on anything that makes you smile!`,
    grounded: true,
    fallback: true,
  };
}

/**
 * Validate a generated summary against authoritative evidence IDs, falling back on mismatch.
 */
export function validateGeneratedSummary(
  reply,
  evidence,
  suggestionContext = null,
  language = "en"
) {
  const validIds = new Set(evidence.filter((e) => e.eligible).map((e) => e.evidence_id));
  if (
    !reply ||
    !Array.isArray(reply.selected_evidence_ids) ||
    typeof reply.summary !== "string" ||
    !reply.summary.trim() ||
    /\b(?:100% safe|guaranteed safe|allergen[ ‑-]?free|(?:peanut|nuts?|dairy|gluten|shellfish|soy|egg|milk)[ ‑-]+(?:free|safe))\b/i.test(
      reply.summary
    ) ||
    reply.selected_evidence_ids.some((id) => !validIds.has(id))
  ) {
    return deterministicEvidenceSummary(evidence, suggestionContext, language);
  }

  return {
    selected_evidence_ids: reply.selected_evidence_ids,
    explanation_categories: reply.explanation_categories ?? {},
    summary: reply.summary.trim(),
    grounded: true,
    fallback: false,
  };
}
