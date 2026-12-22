const ALLERGEN_ALIASES = new Map();

for (const group of [
  ["peanut", "peanuts", "groundnut", "groundnuts", "moongphali"],
  [
    "tree nut",
    "tree nuts",
    "almond",
    "almonds",
    "cashew",
    "cashews",
    "walnut",
    "walnuts",
    "pistachio",
    "pistachios",
    "hazelnut",
    "hazelnuts",
  ],
  ["dairy", "milk", "paneer", "butter", "ghee", "cheese", "yogurt", "curd", "cream", "rasmalai"],
  ["gluten", "wheat", "rava", "semolina"],
  ["egg", "eggs"],
  ["soy", "soya", "soybean", "soybeans", "tofu"],
  ["shellfish", "prawn", "prawns", "shrimp", "crab", "lobster"],
]) {
  for (const label of group) {
    ALLERGEN_ALIASES.set(label, group[0]);
  }
}

function normalizeLabel(value) {
  return value
    .toLowerCase()
    .trim()
    .replace(/[_\s-]+/g, " ");
}

function expandAllergen(value) {
  const key = normalizeLabel(value);
  if (key === "nuts" || key === "nut") {
    return ["peanut", "tree nut"];
  }
  if (key === "seafood") {
    return ["fish", "shellfish"];
  }
  return [ALLERGEN_ALIASES.get(key) ?? key];
}

function dietAllows(diet, food) {
  switch (diet) {
    case "jain":
      return food.veg_type === "veg" && food.jain_friendly === true;
    case "veg":
      return food.veg_type === "veg";
    case "eggetarian":
      return ["veg", "egg"].includes(food.veg_type);
    case "nonveg":
      return ["veg", "egg", "nonveg"].includes(food.veg_type);
    default:
      return false;
  }
}

/**
 * Build a dish eligibility predicate combining profile and session constraints.
 * @param {{ diet: string, allergens: string[] }} profile
 * @param {{ diet?: string, allergens?: string[] }} [session]
 * @returns {(food: { name: string, veg_type: string, jain_friendly: boolean, allergens: string[] }) => boolean}
 */
export function eligibility(profile, session = {}) {
  const blocked = new Set(
    [...profile.allergens, ...(session.allergens ?? [])].flatMap(expandAllergen)
  );

  return (food) => {
    if (!dietAllows(profile.diet, food)) {
      return false;
    }

    if (session.diet !== undefined && !dietAllows(session.diet, food)) {
      return false;
    }

    if (food.allergens.flatMap(expandAllergen).some((allergen) => blocked.has(allergen))) {
      return false;
    }

    const words = food.name.toLowerCase().split(/[^\p{L}\p{N}]+/u);
    if (words.flatMap(expandAllergen).some((allergen) => blocked.has(allergen))) {
      return false;
    }

    const paddedName = ` ${words.join(" ")} `;
    for (const label of blocked) {
      if (paddedName.includes(` ${label} `)) {
        return false;
      }
    }

    return true;
  };
}

/**
 * Compute rounded travel minutes between two coordinates using the haversine formula.
 * @param {{ lat: number, lng: number }} origin
 * @param {{ lat: number, lng: number }} destination
 * @param {{ route_factor: number, speed_kmh: number }} policy
 * @returns {number}
 */
export function travelMinutes(origin, destination, policy) {
  const rad = Math.PI / 180;
  const haversine =
    Math.sin(((origin.lat - destination.lat) * rad) / 2) ** 2 +
    Math.cos(origin.lat * rad) *
      Math.cos(destination.lat * rad) *
      Math.sin(((origin.lng - destination.lng) * rad) / 2) ** 2;
  const km = 2 * 6371 * Math.asin(Math.sqrt(Math.min(1, haversine)));

  return Math.ceil((km * policy.route_factor * 60) / policy.speed_kmh);
}

/**
 * Compute total ETA minutes as travel time plus the longest concurrent dish prep time.
 * @param {number} travel
 * @param {number[]} prepTimes
 * @returns {number}
 */
export function etaMinutes(travel, prepTimes) {
  return travel + Math.max(...prepTimes);
}
