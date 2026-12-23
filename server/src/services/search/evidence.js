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
    ...(dish.spice_level !== null && dish.spice_level !== undefined ? { spice: dish.spice_level } : {}),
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

/**
 * Build a deterministic card-backed summary when generation is unavailable or invalid.
 */
export function deterministicEvidenceSummary(evidence) {
  const eligible = evidence.filter((item) => item.eligible === true);
  if (!eligible.length) {
    return {
      selected_evidence_ids: [],
      explanation_categories: {},
      summary: "No eligible dishes matched your active constraints.",
      grounded: true,
      fallback: true,
    };
  }

  const top = eligible.slice(0, 5);
  return {
    selected_evidence_ids: top.map((item) => item.evidence_id),
    explanation_categories: Object.fromEntries(
      top.map((item) => [item.evidence_id, ["verified_catalogue_match"]])
    ),
    summary: `Eligible options: ${top.map((item) => `${item.display_name} (INR ${item.price})`).join(", ")}.`,
    grounded: true,
    fallback: true,
  };
}

/**
 * Validate a generated summary against authoritative evidence IDs, falling back on mismatch.
 */
export function validateGeneratedSummary(reply, evidence) {
  const validIds = new Set(evidence.filter((e) => e.eligible).map((e) => e.evidence_id));
  if (
    !reply ||
    !Array.isArray(reply.selected_evidence_ids) ||
    typeof reply.summary !== "string" ||
    !reply.summary.trim() ||
    reply.selected_evidence_ids.some((id) => !validIds.has(id))
  ) {
    return deterministicEvidenceSummary(evidence);
  }

  return {
    selected_evidence_ids: reply.selected_evidence_ids,
    explanation_categories: reply.explanation_categories ?? {},
    summary: reply.summary.trim(),
    grounded: true,
    fallback: false,
  };
}
